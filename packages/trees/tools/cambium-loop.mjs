#!/usr/bin/env node
// Persistent hot-WebGPU + parallel-CPU Cambium iteration loop & perceptual tuner.
// Keeps one headless Chrome WebGPU session (`lab/gallery.html?refs=1`) and one Vite server
// warm in the background so `CDNA1` mutations render all 4 views in ~150-300 ms/species,
// and tunes species with credited photograph outlines using CPU geometry and WebGPU renders.
//
// Usage:
//   node tools/cambium-loop.mjs serve [--port 4799] [--cell 256]
//   node tools/cambium-loop.mjs status [--port 4799]
//   node tools/cambium-loop.mjs reload [--port 4799] [--keep-classic]
//   node tools/cambium-loop.mjs compare --species "Stone pine" [--set stone-pine-2] [--parts foliage] --sheet /tmp/study.png
//   node tools/cambium-loop.mjs eval --species "Stone pine,Beech" [--dna CDNA1-...] [--sheet /tmp/out.png] [--with-classic] [--with-studio]
//   node tools/cambium-loop.mjs measure [--species "Spruce"] [--json /tmp/errors.json]
//   node tools/cambium-loop.mjs tune [--species "Stone pine" | --all] [--workers 10] [--iters 48] [--gpu-top 5] [--write]
// Tune defaults to all species with photo outlines; --gpu-top 0 uses CPU scoring.
//   node tools/cambium-loop.mjs stop [--port 4799]

import assert from "node:assert/strict";
import { grownOutline8Az, photoOutlineErr } from "./photo-outline.mjs";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os, { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const TREES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = "/tmp/cambium-loop.json";
const DEFAULT_PORT = 4799;
const DEFAULT_CELL = 256;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter(Boolean);

const RELOAD_EVERY_RENDERS = 120;

const TUNABLE_GENES = [
  "matureHeight",
  "matureYears",
  "apicalDominance",
  "auxinDecay",
  "favorBright",
  "branchingLoss",
  "sympodialRate",
  "reiterationRate",
  "lateralExtension",
  "hydraulicResistance",
  "phototropism",
  "leaderGravitropism",
  "lateralPlagiotropism",
  "branchAngleDeg",
  "lowerLimbAngleDeg",
  "gnarl",
  "crownBreakFrac",
  "juvenileApical",
  "roofFlattening",
  "undersideLift",
  "subCrownClumping",
  "shadeTolerance",
  "foliageDensity",
  "woodStiffness",
  "orderStiffnessDecay",
  "reactionWood",
  "curtainLength",
  "sprayHang",
  "internodeLen",
  "interwhorlRate",
  "budsPerNode",
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findChrome() {
  for (const p of CHROME_CANDIDATES) if (existsSync(p)) return p;
  throw new Error(`No Chrome/Chromium binary found (tried: ${CHROME_CANDIDATES.join(", ")}). Set CHROME_PATH.`);
}

export async function launchChromeCdp(chromePath, profileDir) {
  mkdirSync(profileDir, { recursive: true });
  const proc = spawn(
    chromePath,
    [
      "--headless=new",
      "--mute-audio",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1440,980",
      "--enable-unsafe-webgpu",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );

  const wsUrl = await new Promise((resolveUrl, rejectUrl) => {
    const timer = setTimeout(() => rejectUrl(new Error("Chrome did not open DevTools WebSocket within 15 s")), 15000);
    let stderr = "";
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (m) {
        clearTimeout(timer);
        resolveUrl(m[1]);
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`Chrome exited early (${code}): ${stderr}`));
    });
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    ws.addEventListener("open", () => resolveOpen(), { once: true });
    ws.addEventListener("error", (e) => rejectOpen(new Error(`WebSocket error: ${String(e)}`)), { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else p.resolve(msg.result);
      return;
    }
    const set = listeners.get(msg.method);
    if (set) for (const fn of set) fn(msg.params, msg.sessionId);
  });

  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolveMsg, rejectMsg) => {
      const id = nextId++;
      pending.set(id, { resolve: resolveMsg, reject: rejectMsg });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  const on = (method, fn) => {
    let set = listeners.get(method);
    if (!set) listeners.set(method, (set = new Set()));
    set.add(fn);
    return () => set.delete(fn);
  };

  const { targetInfos } = await send("Target.getTargets");
  let pageTarget = targetInfos.find((t) => t.type === "page");
  if (!pageTarget) {
    const created = await send("Target.createTarget", { url: "about:blank" });
    pageTarget = { targetId: created.targetId };
  }
  const { sessionId } = await send("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);

  const evalInPage = async (expression) => {
    const res = await send(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (res.exceptionDetails) {
      const text = res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Evaluation failed";
      throw new Error(text);
    }
    return res.result?.value;
  };

  return { proc, ws, send, on, sessionId, evalInPage };
}

// These traces come from credited real photographs. The optional studio and
// classic rows can be displayed alongside a render but never enter its score.
const photoOutlines = JSON.parse(readFileSync(resolve(TREES_DIR, "test/outlines.json"), "utf8")).trees;
const PHOTO_METRIC = "photo-outline-v1";
const outlineByName = new Map(photoOutlines.map((o) => [o.name, o]));

// ---------------------------------------------------------------------------
// Parallel CPU Tuner Worker

async function runCpuWorker(task) {
  const { ALL_SPECIES } = await import("../src/species.ts");
  const {
    CAMBIUM_ARCHETYPES,
    compileCambiumDnaFromTraits,
    encodeCambiumDna,
    growCambiumTree,
    simulateCambiumTree,
    speciesToCambiumDna,
  } = await import("../src/index.ts");
  const { Random, hashSeed } = await import("../src/random.ts");

  const GENE_LO_HI = {
    matureHeight: [1.5, 45],
    matureYears: [10, 44],
    apicalDominance: [0.1, 0.98],
    auxinDecay: [0, 1],
    favorBright: [0.1, 0.95],
    branchingLoss: [0.05, 0.7],
    sympodialRate: [0, 0.75],
    reiterationRate: [0, 0.85],
    lateralExtension: [0.15, 1.5],
    hydraulicResistance: [0.55, 4.0],
    phototropism: [0.1, 0.95],
    leaderGravitropism: [0.1, 1],
    lateralPlagiotropism: [0, 0.95],
    branchAngleDeg: [22, 98],
    lowerLimbAngleDeg: [20, 118],
    gnarl: [0, 0.95],
    crownBreakFrac: [0.08, 0.96],
    juvenileApical: [0.1, 0.98],
    roofFlattening: [0, 1],
    undersideLift: [0, 1],
    subCrownClumping: [0, 1],
    shadeTolerance: [0.08, 0.92],
    foliageDensity: [0.25, 1.8],
    woodStiffness: [0.04, 0.95],
    orderStiffnessDecay: [0.15, 1.0],
    reactionWood: [0.05, 0.9],
    curtainLength: [0, 2.0],
    sprayHang: [0, 0.95],
    internodeLen: [0.14, 0.56],
    interwhorlRate: [0, 1],
    budsPerNode: [1, 7],
  };

  const spCache = new Map();
  for (const sp of ALL_SPECIES) {
    if (sp.architecture !== "palm") spCache.set(sp.name, sp);
  }

  const { speciesNames, iters, topK } = task;
  const results = [];

  for (const name of speciesNames) {
    const sp = spCache.get(name);
    const photo = outlineByName.get(name);
    assert.ok(sp && photo, `No Cambium photo target for "${name}"`);

    const specSize = {
      height: sp.height,
      crownRadius: sp.crownRadius,
      crownBase: sp.crownBase,
      trunkRadius: sp.trunkRadius,
    };
    const strictSmoothBroad = sp.leafKind !== "pine" && (sp.pads ?? 0) === 0 && (sp.clusters ?? 0) === 0 && (sp.lobes ?? 0) === 0;
    const isCurtain = (sp.weep ?? 0) >= 0.65;
    const isPendulous = (sp.weep ?? 0) >= 0.35 && !isCurtain;
    const currentDna = speciesToCambiumDna(sp);
    const currentCode = sp.dna ?? encodeCambiumDna(currentDna);
    const baseTrait = compileCambiumDnaFromTraits(sp);

    const rawArch = CAMBIUM_ARCHETYPES.find((a) => a.scanSpecies === sp.name);
    const archSeed = rawArch
      ? {
          ...rawArch,
          name: baseTrait.name,
          latin: baseTrait.latin,
          matureHeight:
            Math.abs(rawArch.matureHeight - baseTrait.matureHeight) / Math.max(1, baseTrait.matureHeight) > 0.35
              ? 0.5 * rawArch.matureHeight + 0.5 * baseTrait.matureHeight
              : rawArch.matureHeight,
          leafColor: sp.leafColor,
          barkColor: sp.barkColor,
          barkPale: sp.barkPale,
          throughTint: [...sp.throughTint],
          scanSpecies: sp.name,
          trunkLeanDeg: baseTrait.trunkLeanDeg,
          elbowRun: baseTrait.elbowRun,
          basalStems: baseTrait.basalStems,
          basitony: baseTrait.basitony,
        }
      : null;

    const anchors = archSeed ? [currentDna, baseTrait, archSeed] : [currentDna, baseTrait];
    const wideGenes = new Set(["matureHeight", "lateralExtension", "crownBreakFrac", "roofFlattening", "branchAngleDeg", "lowerLimbAngleDeg", "apicalDominance", "foliageDensity"]);
    const localBounds = {};
    for (const k of TUNABLE_GENES) {
      const aMin = Math.min(...anchors.map((a) => a[k]));
      const aMax = Math.max(...anchors.map((a) => a[k]));
      const [gLo, gHi] = GENE_LO_HI[k];
      const margin = (gHi - gLo) * (wideGenes.has(k) ? 0.24 : 0.14);
      localBounds[k] = [clamp(aMin - margin, gLo, gHi), clamp(aMax + margin, gLo, gHi)];
    }
    const yrMin = Math.min(...anchors.map((a) => a.matureYears));
    const yrMax = Math.max(...anchors.map((a) => a.matureYears));
    localBounds.matureYears = [Math.max(14, yrMin - 2), Math.min(34, Math.max(yrMin, Math.min(34, yrMax + 1)))];
    const hydMin = Math.min(...anchors.map((a) => a.hydraulicResistance));
    localBounds.hydraulicResistance[0] = Math.max(Math.max(0.82, hydMin - 0.16), localBounds.hydraulicResistance[0]);
    const lossMin = Math.min(...anchors.map((a) => a.branchingLoss));
    localBounds.branchingLoss[0] = Math.max(Math.max(0.08, lossMin - 0.05), localBounds.branchingLoss[0]);

    // Build species-specific legal gene clamps (keeping test contracts safe)
    const enforceBounds = (d) => {
      for (const k of TUNABLE_GENES) {
        const [lo, hi] = localBounds[k];
        d[k] = clamp(d[k], lo, hi);
      }
      if (strictSmoothBroad) {
        d.subCrownClumping = clamp(d.subCrownClumping, 0.05, 0.25);
      } else {
        d.subCrownClumping = clamp(
          d.subCrownClumping,
          Math.max(0.06, baseTrait.subCrownClumping - 0.18),
          Math.min(0.92, Math.max(0.48, baseTrait.subCrownClumping + 0.20)),
        );
      }
      if (sp.name === "Douglas fir" || sp.name === "Western hemlock") {
        d.lowerLimbAngleDeg = clamp(d.lowerLimbAngleDeg, 96, 118);
        d.lateralPlagiotropism = clamp(d.lateralPlagiotropism, 0.72, 0.95);
      }
      if (sp.name === "Beech") {
        d.lateralExtension = clamp(d.lateralExtension, 0.96, 1.48);
      }
      if (sp.name === "Stone pine" || sp.name === "Coast live oak" || sp.name === "Monterey cypress") {
        d.lateralExtension = clamp(d.lateralExtension, 0.92, 1.5);
      }
      if (sp.name === "Monterey cypress") {
        d.roofFlattening = clamp(d.roofFlattening, 0.55, 0.95);
      }
      if (sp.name === "Stone pine") {
        d.roofFlattening = clamp(d.roofFlattening, 0.78, 0.96);
        d.undersideLift = clamp(d.undersideLift, 0.58, 0.95);
        d.apicalDominance = clamp(d.apicalDominance, 0.22, 0.40);
        d.branchAngleDeg = clamp(d.branchAngleDeg, 36, 68);
        d.lowerLimbAngleDeg = clamp(d.lowerLimbAngleDeg, 48, 88);
      }
      if (sp.name === "Lombardy poplar") {
        d.lateralExtension = clamp(d.lateralExtension, 0.15, 0.36);
        d.apicalDominance = clamp(d.apicalDominance, 0.78, 0.96);
      }
      if ((sp.weep ?? 0) < 0.2) d.curtainLength = 0;
      else if (isCurtain) {
        d.curtainLength = clamp(d.curtainLength, 1.68, 1.98);
        d.foliageDensity = clamp(d.foliageDensity, 1.35, 1.76);
      } else if (isPendulous) {
        d.curtainLength = clamp(d.curtainLength, 0.45, 1.08);
      }
      if (sp.architecture === "conifer" && sp.leafKind !== "pine" && (sp.pads ?? 0) < 0.3) {
        d.interwhorlRate = clamp(d.interwhorlRate, 0.02, 0.10);
        d.apicalDominance = clamp(d.apicalDominance, Math.max(0.72, baseTrait.apicalDominance - 0.08), 0.98);
        d.lateralPlagiotropism = clamp(d.lateralPlagiotropism, 0.78, 0.95);
        d.lateralExtension = clamp(d.lateralExtension, Math.max(0.48, baseTrait.lateralExtension - 0.10), 1.3);
        d.foliageDensity = clamp(d.foliageDensity, 0.52, Math.min(1.08, Math.max(0.78, baseTrait.foliageDensity)));
      }
      if (sp.leafKind === "pine" && sp.leader < 0.55) {
        d.apicalDominance = clamp(d.apicalDominance, 0.18, 0.44);
        d.lateralExtension = clamp(d.lateralExtension, 0.78, 1.45);
        d.roofFlattening = clamp(d.roofFlattening, Math.max(0.50, baseTrait.roofFlattening - 0.12), 0.96);
        d.budsPerNode = Math.max(3, Math.round(d.budsPerNode));
      }
      if (sp.openness >= 0.40 && sp.architecture !== "shrub") {
        d.foliageDensity = clamp(d.foliageDensity, 0.50, 1.05);
      }
      if (strictSmoothBroad && sp.openness < 0.25) {
        d.foliageDensity = clamp(d.foliageDensity, 1.12, 1.75);
      }
      d.matureYears = Math.round(d.matureYears);
      d.budsPerNode = Math.round(d.budsPerNode);
      d.curtainOrder = archSeed ? archSeed.curtainOrder : baseTrait.curtainOrder;
      d.name = baseTrait.name;
      d.latin = baseTrait.latin;
      d.phyllotaxis = baseTrait.phyllotaxis;
      d.twigForm = baseTrait.twigForm;
      d.leafColor = sp.leafColor;
      d.barkColor = sp.barkColor;
      d.barkPale = sp.barkPale;
      d.throughTint = [...sp.throughTint];
      d.scanSpecies = sp.name;
      d.basalStems = baseTrait.basalStems;
      d.basitony = baseTrait.basitony;
      d.trunkLeanDeg = baseTrait.trunkLeanDeg;
      d.elbowRun = baseTrait.elbowRun;
      d.undersideLift = sp.name === "California sycamore" ? baseTrait.undersideLift : d.undersideLift;
      return d;
    };

    const specR = sp.crownRadius / sp.height;
    const specB = sp.crownBase / sp.height;

    const passesSeed42SimGuards = (sim) => {
      if (sim.twigs.count < 200) return false;
      const sr = sim.crownRadius / Math.max(0.1, sim.height);
      const sb = sim.crownBase / Math.max(0.1, sim.height);
      if (sp.architecture === "shrub") {
        let basal0 = 0;
        for (let i = 1; i < sim.skeleton.count; i++) if (sim.skeleton.parent[i] === 0 && sim.skeleton.order[i] === 0) basal0++;
        if (basal0 < 2 || sb >= 0.20) return false;
      }
      if (sp.name === "Stone pine" && sr <= 0.49) return false;
      if (sp.name === "Lombardy poplar" && (sr < 0.08 || sr > 0.21)) return false;
      if ((sp.name === "Subalpine fir" || sp.name === "Leyland cypress") && sr >= 0.26) return false;
      if (sp.name === "Eucalyptus" && sr < 0.40) return false;
      if (sp.name === "Monterey cypress" && sr <= 0.45) return false;
      if (sp.name === "Torrey pine" && sb > 0.46) return false;
      if (sp.name === "Oak" && sr < 0.56) return false;
      if (sp.name === "Red oak" && sr > 0.53) return false;
      return true;
    };

    const growOpts = sp.architecture === "shrub" ? {} : { footStems: Math.max(1, Math.round(sp.stems || 1)) };
    const measurePhoto = (tree) => photoOutlineErr(grownOutline8Az(tree, photo.bands).bands, photo);
    const h = sp.height;
    const traceSize = { height: h, crownRadius: photo.crownRadius * h, crownBase: photo.crownBase * h, trunkRadius: sp.trunkRadius };
    const photoAt = (species, seed) =>
      measurePhoto(growCambiumTree(species, traceSize, seed, undefined, growOpts));

    // Search with one seed using the traced dimensions for the photo score.
    const screenSimOnly = (dna) => {
      const cand = enforceBounds({ ...dna, throughTint: [...dna.throughTint] });
      const code = encodeCambiumDna(cand);
      const spCand = { ...sp, dna: code };
      const effDna = speciesToCambiumDna(spCand);
      const sim = simulateCambiumTree(effDna, 42, { years: effDna.matureYears, computeShadows: false });
      if (!passesSeed42SimGuards(sim)) return null;
      const q = [0, 0, 0, 0];
      const tw = sim.twigs;
      for (let i = 0; i < tw.count; i++) {
        const a = Math.atan2(tw.z[i], tw.x[i]);
        q[a >= 0 ? (a < Math.PI * 0.5 ? 0 : 1) : a >= -Math.PI * 0.5 ? 3 : 2]++;
      }
      const qMin = Math.min(q[0], q[1], q[2], q[3]);
      const qMax = Math.max(1, q[0], q[1], q[2], q[3]);
      const quadBal = qMin / qMax;
      if ((sp.lean ?? 0) === 0 && quadBal < 0.32) return null;

      return { dna: effDna, code, loss: photoAt(spCand, 42) };
    };

    // Stage 2: Validate species dimensions and the measured photo outline across seeds.
    const validateFinalist = (dna) => {
      const cand = enforceBounds({ ...dna, throughTint: [...dna.throughTint] });
      const code = encodeCambiumDna(cand);
      const spCand = { ...sp, dna: code };
      const effDna = speciesToCambiumDna(spCand);
      const seeds = [11, 42];
      let relHErr = 0;
      let rErr = 0;
      let bErr = 0;
      let minTwigs = Infinity;
      let azBalSum = 0;
      let clumpAreaSum = 0;
      let rGrad = 0;

      for (const sd of seeds) {
        const sim = simulateCambiumTree(effDna, sd, { years: effDna.matureYears, computeShadows: false });
        if (sim.twigs.count < minTwigs) minTwigs = sim.twigs.count;
        if (sd === 42 && !passesSeed42SimGuards(sim)) return null;
        const sr = sim.crownRadius / Math.max(0.1, sim.height);
        const sb = sim.crownBase / Math.max(0.1, sim.height);
        relHErr += Math.abs(sim.height - sp.height) / sp.height;
        rErr += Math.abs(sr - specR);
        bErr += Math.abs(sb - specB);

        const grown = growCambiumTree(spCand, specSize, sd, undefined, growOpts);
        let sR2 = 0;
        let mnR = Infinity;
        let mxR = 0;
        for (let i = 0; i < grown.clumps.count; i++) {
          const cr = grown.clumps.radius[i];
          sR2 += cr * cr;
          if (cr < mnR) mnR = cr;
          if (cr > mxR) mxR = cr;
        }
        if (grown.clumps.count === 0) return null;
        if (sd === 42) {
          if (sp.name === "Silver birch" && grown.clumps.count >= 332) return null;
          if (sp.name === "Weeping willow" && grown.clumps.count < 372) return null;
          if (["Stone pine", "Monterey cypress", "Coast live oak", "Oak"].includes(sp.name)) {
            const unlifted = growCambiumTree({ ...spCand, canopyLift: 0 }, specSize, 42, undefined, growOpts);
            const innerLow = (t) => {
              let cnt = 0;
              const midY = specSize.crownBase + 0.44 * (specSize.height - specSize.crownBase);
              for (let i = 0; i < t.clumps.count; i++) {
                if (t.clumps.y[i] < midY && Math.hypot(t.clumps.x[i], t.clumps.z[i]) < 0.60 * specSize.crownRadius) cnt++;
              }
              return cnt;
            };
            if (innerLow(grown) >= innerLow(unlifted)) return null;
          }
        }
        clumpAreaSum += sR2 / (specSize.crownRadius ** 2);
        rGrad += mnR > 1e-3 ? mxR / mnR : 1;

        const { azBalance } = grownOutline8Az(grown, 12);
        azBalSum += azBalance;
      }

      if (minTwigs < 200) return null;
      const n = seeds.length;
      const meanH = relHErr / n;
      const meanR = rErr / n;
      const meanB = bErr / n;
      const meanSumR2 = clumpAreaSum / n;
      const meanAz = azBalSum / n;
      const meanGrad = rGrad / n;
      if (meanH > 0.20 || meanR > 0.18 || meanB > 0.16) return null;
      if ((sp.lean ?? 0) === 0 && !isCurtain && meanAz < 0.45) return null;

      // Preserve the existing regression checks at the traced tree's dimensions.
      for (const traceSeeds of [[1, 2, 77], [2, 7, 19, 31, 53, 69, 101, 503]]) {
        const traceError = traceSeeds.reduce((sum, seed) => sum + photoAt(spCand, seed), 0) / traceSeeds.length;
        if (traceError >= 0.138) return null;
      }

      const photoScore = (photoAt(spCand, 11) + photoAt(spCand, 42)) / 2;
      return {
        dna: effDna,
        code,
        loss: photoScore,
        meanH,
        meanR,
        meanB,
        meanSumR2,
        meanAz,
        meanGrad,
        photoScore,
      };
    };

    const seedsList = archSeed ? [currentDna, archSeed, baseTrait] : [currentDna, baseTrait];
    const rng = new Random(hashSeed(sp.name.length * 101 + 7) ^ 0x517cc1b7);
    const pool = [];
    for (const sDna of seedsList) {
      const r = screenSimOnly(sDna);
      if (r) pool.push(r);
    }
    if (pool.length === 0) {
      const fallback = enforceBounds({ ...(archSeed ?? baseTrait), throughTint: [...sp.throughTint] });
      pool.push({ dna: fallback, code: encodeCambiumDna(fallback), loss: Infinity });
    }
    pool.sort((a, b) => a.loss - b.loss);

    const topPool = pool;
    // On a tree with planned limbs these two change nothing (the second only the sprawling plan reads), so a step on them is a step lost.
    const sprawls = (currentDna.elbowRun ?? 0) > 0 && (currentDna.scaffoldSweep ?? 0) > 0.45;
    const liveGenes = (currentDna.scaffoldPlanForks ?? 0) > 0
      ? TUNABLE_GENES.filter((k) => k !== "interwhorlRate" && (k !== "lowerLimbAngleDeg" || sprawls))
      : TUNABLE_GENES;

    for (let it = 0; it < iters; it++) {
      const parent = topPool[rng.int(Math.min(topPool.length, 3))].dna;
      const cand = { ...parent, throughTint: [...parent.throughTint] };
      const temp = it < iters * 0.45 ? 0.28 : it < iters * 0.8 ? 0.16 : 0.10;
      const nMut = it < iters * 0.5 ? 3 : 2;
      for (let m = 0; m < nMut; m++) {
        const gk = liveGenes[rng.int(liveGenes.length)];
        const [lo, hi] = localBounds[gk];
        cand[gk] = clamp(cand[gk] + rng.gauss() * (hi - lo) * temp, lo, hi);
      }
      const ev = screenSimOnly(cand);
      if (!ev) continue;
      if (topPool.some((entry) => entry.code === ev.code)) continue;
      topPool.push(ev);
      topPool.sort((a, b) => a.loss - b.loss);
      if (topPool.length > 8) topPool.length = 8;
    }

    const finalists = new Map();
    for (const dna of [...topPool.map((entry) => entry.dna), ...seedsList]) {
      const code = encodeCambiumDna(enforceBounds({ ...dna, throughTint: [...dna.throughTint] }));
      if (!finalists.has(code)) finalists.set(code, validateFinalist(dna));
    }
    const currentPhotoError = (photoAt(sp, 11) + photoAt(sp, 42)) / 2;
    const candidates = [...finalists.values()]
      .filter((d) => d && d.code !== currentCode)
      .sort((a, b) => a.loss - b.loss)
      .slice(0, topK);
    results.push({
      species: sp.name,
      currentCode,
      currentPhotoError,
      candidates: candidates.map((d) => ({
        code: d.code,
        relHErr: Number((d.meanH * 100).toFixed(1)),
        rErr: Number(d.meanR.toFixed(3)),
        bErr: Number(d.meanB.toFixed(3)),
        clumpAreaRatio: Number(d.meanSumR2.toFixed(2)),
        azBalance: Number(d.meanAz.toFixed(2)),
        rGrad: Number(d.meanGrad.toFixed(2)),
        cpuPhotoError: d.photoScore,
      })),
    });
  }
  return results;
}

if (!isMainThread && workerData?.mode === "cpu-tune") {
  const out = await runCpuWorker(workerData);
  parentPort.postMessage(out);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Daemon Server

async function startServer(port, cell) {
  const [{ createServer }, { readManifest, setsFor }] = await Promise.all([
    import("vite"),
    import("../lab/referenceRow.ts"),
  ]);

  const manifest = readManifest(readFileSync(resolve(TREES_DIR, "lab/references/manifest.json"), "utf8"));
  const getRefSpec = (name, bare, requestedSet) => {
    const sets = setsFor(manifest, name, bare ? "bare" : "leaf");
    const chosen = requestedSet ? sets.find(s => s.set === requestedSet) : sets[0];
    if (!chosen) return null;
    const pic = chosen.pictures;
    return {
      set: chosen.set,
      tee: pic.get("tee")?.file ? `/lab/references/${pic.get("tee").file}` : null,
      fairway60: pic.get("60m")?.file ? `/lab/references/${pic.get("60m").file}` : null,
      under: pic.get("under")?.file ? `/lab/references/${pic.get("under").file}` : null,
      foot: pic.get("foot")?.file ? `/lab/references/${pic.get("foot").file}` : null,
    };
  };

  const profileDir = mkdtempSync(join(tmpdir(), "cambium-loop-"));
  const vite = await createServer({
    root: TREES_DIR,
    server: { port: 0, host: "127.0.0.1" },
    logLevel: "silent",
  });
  await vite.listen();
  const vitePort = vite.httpServer.address().port;
  const viteUrl = `http://127.0.0.1:${vitePort}`;
  const chromePath = findChrome();
  const chrome = await launchChromeCdp(chromePath, profileDir);

  const waitReady = async () => {
    const t0 = Date.now();
    while (true) {
      const state = await chrome.evalInPage(
        `(() => ({ ready: Boolean(window.__gallery), status: document.getElementById("gstatus-line")?.textContent ?? "" }))()`,
      );
      if (state.ready) break;
      if (state.status.startsWith("Failed:")) throw new Error(`Gallery failed: ${state.status}`);
      if (Date.now() - t0 > 90000) throw new Error(`Timed out waiting for __gallery (${state.status})`);
      await new Promise((r) => setTimeout(r, 120));
    }
    await chrome.evalInPage(`(async () => {
      window.__loopMod = await import("/src/referenceCalibration.ts");
      window.__loopImgs = window.__loopImgs || { ref: new Map(), classic: new Map() };
      window.__loopDecode = (url) => new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0);
          const id = ctx.getImageData(0, 0, c.width, c.height);
          res({ img, pixels: { width: c.width, height: c.height, data: id.data } });
        };
        img.onerror = () => rej(new Error("Failed to load " + url));
        img.src = url;
      });
    })()`);
  };

  const navUrl = `${viteUrl}/lab/gallery.html?refs=1&species=Oak&thumbs=0&wind=0&growth=cambium&cell=${cell}`;
  const loadDone = new Promise((r) => {
    const off = chrome.on("Page.loadEventFired", () => {
      off();
      r();
    });
  });
  await chrome.send("Page.navigate", { url: navUrl }, chrome.sessionId);
  await loadDone;
  await waitReady();

  const refCache = new Map();
  const classicCache = new Map();
  let totalRenders = 0;
  let rendersSinceReload = 0;

  // Serialize Chrome WebGPU operations cleanly on a FIFO promise queue
  let queue = Promise.resolve();
  const serialized = (fn) => {
    const p = queue.then(fn, fn);
    queue = p.catch(() => {});
    return p;
  };

  const reloadPage = async (clearClassic = true) => {
    const t0 = Date.now();
    if (clearClassic) classicCache.clear();
    const waitLoad = new Promise((r) => {
      const off = chrome.on("Page.loadEventFired", () => {
        off();
        r();
      });
    });
    await chrome.send("Page.reload", { ignoreCache: true }, chrome.sessionId);
    await waitLoad;
    await waitReady();
    rendersSinceReload = 0;
    return Date.now() - t0;
  };

  const ensureRefAndClassic = async (spName, bare, wind, seed, specimenRatios, needClassicImgs, withStudio, studioSet) => {
    const key = `${spName}|${bare ? "bare" : "leaf"}|${wind}|${seed}|${specimenRatios ? "fit" : "default"}`;
    const refSpec = withStudio ? getRefSpec(spName, bare, studioSet) : null;
    const refKey = `${spName}|${bare ? "bare" : "leaf"}|${refSpec?.set ?? ""}`;

    if (!refCache.has(refKey) && refSpec) {
      const refData = await chrome.evalInPage(`(async () => {
        const spec = ${JSON.stringify(refSpec)};
        const dec = {};
        for (const k of ["tee", "fairway60", "under", "foot"]) {
          if (spec[k]) dec[k] = await window.__loopDecode(spec[k]);
        }
        window.__loopImgs.ref.set(${JSON.stringify(refKey)}, dec);
        if (!dec.tee && !dec.fairway60) return null;
        return window.__loopMod.extractReferenceProfile({
          tee: dec.tee?.pixels,
          fairway60: dec.fairway60?.pixels,
          under: dec.under?.pixels,
          foot: dec.foot?.pixels,
        });
      })()`);
      refCache.set(refKey, { refSet: refSpec.set, refProfile: refData });
    } else if (refSpec) {
      // Ensure in-page decoded ref images exist after periodic reload
      await chrome.evalInPage(`(async () => {
        if (window.__loopImgs.ref.has(${JSON.stringify(refKey)})) return;
        const spec = ${JSON.stringify(refSpec)};
        const dec = {};
        for (const k of ["tee", "fairway60", "under", "foot"]) {
          if (spec[k]) dec[k] = await window.__loopDecode(spec[k]);
        }
        window.__loopImgs.ref.set(${JSON.stringify(refKey)}, dec);
      })()`);
    }

    if (needClassicImgs) {
      const hasInPage = await chrome.evalInPage(`Boolean(window.__loopImgs.classic.has(${JSON.stringify(key)}))`);
      if (!classicCache.has(key) || (needClassicImgs && !hasInPage)) {
        const clsProfile = await chrome.evalInPage(`(async () => {
          window.__gallery.forget();
          const out = await window.__gallery.render({ refs: true, bare: ${JSON.stringify(bare)}, look: "real", growthModel: "classic", wind: ${wind}, seed: ${seed}, specimenRatios: ${JSON.stringify(specimenRatios ?? undefined)}, species: [${JSON.stringify(spName)}] });
          const byView = new Map(out.cells.map((c) => [c.view, c]));
          const dec = {};
          for (const [gv, k] of [["tee25", "tee"], ["fairway60", "fairway60"], ["up", "under"], ["foot", "foot"]]) {
            const c = byView.get(gv);
            if (c) dec[k] = await window.__loopDecode(c.dataURL);
          }
          window.__loopImgs.classic.set(${JSON.stringify(key)}, dec);
          return window.__loopMod.extractReferenceProfile({
            tee: dec.tee?.pixels,
            fairway60: dec.fairway60?.pixels,
            under: dec.under?.pixels,
            foot: dec.foot?.pixels,
          });
        })()`);
        classicCache.set(key, clsProfile);
        rendersSinceReload++;
      }
    }

    return {
      refEntry: (withStudio ? refCache.get(refKey) : null) ?? { refSet: null, refProfile: null },
      classicProfile: (needClassicImgs ? classicCache.get(key) : null) ?? null,
    };
  };

  const evaluateBatch = async (body) => {
    const speciesList = body.species ?? [];
    const dnaBySpecies = body.dnaBySpecies ?? {};
    const apply = Boolean(body.apply);
    const bare = Boolean(body.bare);
    const wind = Number(body.wind ?? 0);
    const seed = Number(body.seed ?? 7);
    assert.ok(Number.isSafeInteger(seed) && Number.isFinite(wind), "Invalid render seed or wind");
    const withSheet = Boolean(body.withSheet);
    const parts = body.parts ?? "all";
    assert.ok(["all", "wood", "foliage"].includes(parts), "Expected --parts all, wood or foliage");
    const withClassic = Boolean(body.withClassic);
    const study = body.reference === "studio";
    const withStudio = study || Boolean(body.withStudio);

    const results = [];
    for (const spName of speciesList) {
      if (rendersSinceReload >= RELOAD_EVERY_RENDERS) {
        await reloadPage(false);
      }
      const overrideDna = dnaBySpecies[spName] ?? null;
      const photo = bare || study ? null : outlineByName.get(spName);
      const specimenRatios = photo ? { crownRadius: photo.crownRadius, crownBase: photo.crownBase } : null;
      const { refEntry, classicProfile } = await ensureRefAndClassic(spName, bare, wind, seed, specimenRatios, withClassic, withStudio, body.studioSet);
      if (study && !refEntry.refProfile) throw new Error(`No AI reference ${body.studioSet ?? "set"} for ${spName}`);

      const t0 = Date.now();
      const pageOut = await chrome.evalInPage(`(async () => {
        const sp = window.__gallery.species.find((s) => s.name === ${JSON.stringify(spName)});
        if (!sp) throw new Error("Unknown species: " + ${JSON.stringify(spName)});
        const origDna = sp.dna;
        const override = ${JSON.stringify(overrideDna)};
        if (override !== null) sp.dna = override;
        try {
          window.__gallery.forget();
          const out = await window.__gallery.render({
            refs: true, bare: ${JSON.stringify(bare)}, look: "real", growthModel: "cambium",
            wind: ${wind}, seed: ${seed}, species: [${JSON.stringify(spName)}],
            parts: ${JSON.stringify(parts)}, measureOutline: ${Boolean(photo && parts === "all")}, specimenRatios: ${JSON.stringify(specimenRatios ?? undefined)},
          });
          const byView = new Map(out.cells.map((c) => [c.view, c]));
          const dec = {};
          for (const [gv, k] of [["tee25", "tee"], ["fairway60", "fairway60"], ["up", "under"], ["foot", "foot"]]) {
            const c = byView.get(gv);
            if (c) dec[k] = await window.__loopDecode(c.dataURL);
          }
          const liveProfile = window.__loopMod.extractReferenceProfile({
            tee: dec.tee?.pixels,
            fairway60: dec.fairway60?.pixels,
            under: dec.under?.pixels,
            foot: dec.foot?.pixels,
          });
          if (${JSON.stringify(withSheet)}) {
            window.__loopImgs.lastLive = window.__loopImgs.lastLive || new Map();
            window.__loopImgs.lastLive.set(${JSON.stringify(spName)}, dec);
          }
          return {
            liveProfile,
            photoBands: byView.get("fairway60")?.outlineBands ?? null,
          };
        } finally {
          if (!${JSON.stringify(apply)}) sp.dna = origDna;
        }
      })()`);
      const ms = Date.now() - t0;
      totalRenders++;
      rendersSinceReload++;

      const error = photo && pageOut.photoBands ? photoOutlineErr(pageOut.photoBands, photo) : null;
      const score100 = error === null ? null : 100 * Math.exp(-error);
      results.push({
        species: spName,
        seed,
        ms,
        score100,
        photoUrl: photo?.photo ?? null,
        parts,
        reference: study ? "studio" : "photograph",
        photoStatus: study ? "not-applicable" : parts !== "all" ? "partial-tree" : bare ? "bare" : !photo ? "missing-photo" : error === null ? "unmeasurable" : "scored",
        photoErrorPercent: error === null ? null : 100 * error,
        refSet: refEntry.refSet,
        // Studio scenes include background trees and turf that defeat the generic
        // foreground heuristic. Keep the images for direct visual comparison.
        refProfile: study ? null : refEntry.refProfile,
        classicProfile,
        liveProfile: pageOut.liveProfile,
      });
    }

    let sheets = [];
    if (withSheet && results.length > 0) {
      sheets = await chrome.evalInPage(`(() => {
        const res = ${JSON.stringify(results)};
        const withClassic = ${JSON.stringify(withClassic)};
        const withStudio = ${JSON.stringify(withStudio)};
        const bare = ${JSON.stringify(bare)};
        const wind = ${wind};
        const colW = [540, 540, 200, 200];
        const gap = 8;
        const pad = 12;
        const rowH = 304;
        const headH = 44;
        const rowLabels = 20;
        const rowsPerSp = 1 + Number(withClassic) + Number(withStudio);
        const sheetW = pad * 2 + colW.reduce((a, b) => a + b, 0) + gap * 3;
        const rowCanvases = [];
        const refKey = (n) => n + "|" + (bare ? "bare" : "leaf");
        const clsKey = (r) => refKey(r.species) + "|" + wind + "|" + ${seed} + "|" + (r.photoUrl ? "fit" : "default");

        for (const r of res) {
          const sheetH = headH + rowH * rowsPerSp + rowLabels * rowsPerSp + gap * (rowsPerSp + 1);
          const c = document.createElement("canvas");
          c.width = sheetW;
          c.height = sheetH;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#efe9dc";
          ctx.fillRect(0, 0, sheetW, sheetH);

          ctx.fillStyle = "#1d241c";
          ctx.font = "bold 16px system-ui, -apple-system, sans-serif";
          const l = r.liveProfile;
          const rp = r.refProfile;
          const cp = r.classicProfile;
          const topLine = r.species + (r.reference === "studio" ? "  |  AI reference: " + r.refSet : "  |  photo outline error " + (r.photoErrorPercent === null ? "n/a" : r.photoErrorPercent.toFixed(1) + "%"))
            + "  |  r/H=" + l.rOverH.toFixed(2) + (cp ? (" (cls " + cp.rOverH.toFixed(2) + (rp ? ", studio " + rp.rOverH.toFixed(2) : "") + ")") : "")
            + "  base/H=" + l.baseOverH.toFixed(2) + (cp ? (" (cls " + cp.baseOverH.toFixed(2) + ")") : "")
            + "  poro=" + l.skyPorosity.toFixed(2) + (rp ? (" (studio " + rp.skyPorosity.toFixed(2) + ")") : "");
          ctx.fillText(r.reference === "studio" ? r.species + "  |  AI reference: " + r.refSet : topLine, pad, 20);

          ctx.fillStyle = "#485144";
          ctx.font = "12px ui-monospace, SFMono-Regular, monospace";
          const subLine = "wire=" + (l.perimeterWireShare * 100).toFixed(1) + "%"
            + (rp ? (" (ref " + (rp.perimeterWireShare * 100).toFixed(1) + "%)") : "")
            + "  canopyCtr=" + l.canopyContrastRatio.toFixed(2) + (rp ? (" (studio " + rp.canopyContrastRatio.toFixed(2) + ")") : "")
            + "  girth/H=" + l.trunkGirthOverH.toFixed(3)
            + "  " + r.ms + "ms";
          ctx.fillText(r.reference === "studio" ? "25 m · 60 m · underside · trunk foot  |  seed " + r.seed + "  |  " + r.parts : subLine, pad, 38);

          const drawRow = (yTop, title, imgsByKey) => {
            ctx.fillStyle = "#3c4338";
            ctx.font = "bold 11px system-ui, -apple-system, sans-serif";
            ctx.fillText(title, pad, yTop + 14);
            const yImg = yTop + rowLabels;
            let x = pad;
            for (let k = 0; k < 4; k++) {
              const keys = ["tee", "fairway60", "under", "foot"];
              const w = colW[k];
              const entry = imgsByKey?.[keys[k]];
              ctx.fillStyle = "#d9d2c2";
              ctx.fillRect(x, yImg, w, rowH);
              if (entry) {
                const iw = entry.img.naturalWidth;
                const ih = entry.img.naturalHeight;
                const scale = Math.min(w / iw, rowH / ih);
                const dw = iw * scale, dh = ih * scale;
                ctx.drawImage(entry.img, x + (w - dw) / 2, yImg + (rowH - dh) / 2, dw, dh);
              }
              x += w + gap;
            }
          };

          let y = headH;
          if (withStudio) {
            drawRow(y, "STUDIO ART (" + (r.refSet ?? "none") + ")", window.__loopImgs.ref.get(refKey(r.species) + "|" + (r.refSet ?? "")));
            y += rowLabels + rowH + gap;
          }
          if (withClassic) {
            drawRow(y, "CLASSIC (comparison, wind=" + wind + " m/s)", window.__loopImgs.classic.get(clsKey(r)));
            y += rowLabels + rowH + gap;
          }
          drawRow(y, "CAMBIUM (" + r.parts + ", wind=" + wind + " m/s)", window.__loopImgs.lastLive?.get(r.species));
          rowCanvases.push(c);
        }

        const outSheets = [];
        const batchSize = 5;
        for (let b = 0; b < rowCanvases.length; b += batchSize) {
          const slice = rowCanvases.slice(b, b + batchSize);
          const outC = document.createElement("canvas");
          outC.width = slice[0].width;
          outC.height = slice.reduce((s, c) => s + c.height, 0) + (slice.length - 1) * 10;
          const ctx = outC.getContext("2d");
          ctx.fillStyle = "#e2dccd";
          ctx.fillRect(0, 0, outC.width, outC.height);
          let y = 0;
          for (const rc of slice) {
            ctx.drawImage(rc, 0, y);
            y += rc.height + 10;
          }
          outSheets.push(outC.toDataURL("image/png"));
        }
        return outSheets;
      })()`);
    }

    return { photoMetric: PHOTO_METRIC, results, sheets };
  };

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      chrome.ws.close();
    } catch {
      // ignore
    }
    try {
      chrome.proc.kill("SIGKILL");
    } catch {
      // ignore
    }
    try {
      await vite.close();
    } catch {
      // ignore
    }
    try {
      rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    try {
      if (existsSync(STATE_FILE)) rmSync(STATE_FILE, { force: true });
    } catch {
      // ignore
    }
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/status") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            photoMetric: PHOTO_METRIC,
            pid: process.pid,
            port,
            viteUrl,
            cell,
            totalRenders,
            rendersSinceReload,
            cachedRefs: refCache.size,
            cachedClassic: classicCache.size,
          }),
        );
        return;
      }

      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};

      if (req.method === "POST" && req.url === "/reload") {
        const reloadMs = await serialized(() => reloadPage(body.clearClassic !== false));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, reloadMs }));
        return;
      }

      if (req.method === "POST" && req.url === "/eval") {
        const out = await serialized(() => evaluateBatch(body));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
        return;
      }

      if (req.method === "POST" && req.url === "/stop") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        server.close(async () => {
          await shutdown();
          process.exit(0);
        });
        return;
      }

      res.writeHead(404);
      res.end("Not found");
    } catch (err) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.stack || err.message : String(err) }));
    }
  });

  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  writeFileSync(STATE_FILE, JSON.stringify({ pid: process.pid, port, viteUrl, cell, startedAt: new Date().toISOString() }, null, 2));
  process.stdout.write(`cambium-loop daemon ready on http://127.0.0.1:${port} (vite ${viteUrl}, cell=${cell})\n`);

  process.on("SIGINT", async () => {
    await shutdown();
    process.exit(0);
  });
  process.on("SIGTERM", async () => {
    await shutdown();
    process.exit(0);
  });
}

// ---------------------------------------------------------------------------
// HTTP Client & CLI Commands

async function postJson(port, path, payload) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: path === "/status" ? "GET" : "POST",
    headers: path === "/status" ? undefined : { "content-type": "application/json" },
    body: path === "/status" ? undefined : JSON.stringify(payload ?? {}),
  });
  const txt = await res.text();
  if (!res.ok) throw new Error(`cambium-loop ${path} failed (${res.status}): ${txt}`);
  return JSON.parse(txt);
}

function batchPath(base, i, n) {
  if (n <= 1) return base;
  const ext = extname(base) || ".png";
  const stem = base.slice(0, base.length - ext.length);
  return `${stem}-${i + 1}${ext}`;
}

function parseCli(argv) {
  const cmd = argv[0];
  const opts = {
    cmd,
    port: DEFAULT_PORT,
    cell: DEFAULT_CELL,
    species: null,
    dna: null,
    apply: false,
    bare: false,
    wind: 0,
    sheet: null,
    seed: 7,
    withClassic: false,
    withStudio: false,
    parts: "all",
    json: null,
    keepClassic: false,
    workers: Math.min(10, Math.max(2, os.cpus().length - 2)),
    iters: 48,
    gpuTop: 5,
    write: false,
  };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port" && argv[i + 1]) opts.port = Number(argv[++i]);
    else if (a === "--cell" && argv[i + 1]) opts.cell = Number(argv[++i]);
    else if (a === "--species" && argv[i + 1]) {
      const list = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
      opts.species = opts.species ? [...opts.species, ...list] : list;
    } else if (a === "--all") opts.species = null;
    else if (a === "--set" && argv[i + 1]) opts.studioSet = argv[++i];
    else if (a === "--parts" && argv[i + 1]) opts.parts = argv[++i];
    else if (a === "--seed" && argv[i + 1]) opts.seed = Number(argv[++i]);
    else if (a === "--dna" && argv[i + 1]) opts.dna = argv[++i];
    else if (a === "--apply") opts.apply = true;
    else if (a === "--bare") opts.bare = true;
    else if (a === "--wind" && argv[i + 1]) opts.wind = Number(argv[++i]);
    else if (a === "--sheet" && argv[i + 1]) opts.sheet = resolve(process.cwd(), argv[++i]);
    else if (a === "--with-classic") opts.withClassic = true;
    else if (a === "--with-studio") opts.withStudio = true;
    else if (a === "--json" && argv[i + 1]) opts.json = resolve(process.cwd(), argv[++i]);
    else if (a === "--keep-classic") opts.keepClassic = true;
    else if (a === "--workers" && argv[i + 1]) opts.workers = Number(argv[++i]);
    else if (a === "--iters" && argv[i + 1]) opts.iters = Number(argv[++i]);
    else if (a === "--gpu-top" && argv[i + 1]) opts.gpuTop = Number(argv[++i]);
    else if (a === "--write") opts.write = true;
  }
  return opts;
}

async function isDaemonUp(port) {
  try {
    return (await postJson(port, "/status")).photoMetric === PHOTO_METRIC;
  } catch {
    return false;
  }
}

async function runEval(opts) {
  const { ALL_SPECIES } = await import("../src/species.ts");
  const study = opts.cmd === "compare";
  const list = opts.species ?? (study ? ["Stone pine"] : photoOutlines.map((photo) => photo.name));
  const dnaBySpecies = {};
  if (opts.dna && list.length === 1) dnaBySpecies[list[0]] = opts.dna;
  for (const n of list) {
    assert.ok(ALL_SPECIES.some((s) => s.name === n), `Unknown species: ${n}`);
  }
  const out = await postJson(opts.port, "/eval", {
    species: list,
    dnaBySpecies,
    apply: opts.apply,
    bare: opts.bare,
    wind: opts.wind,
    parts: opts.parts,
    seed: opts.seed,
    withSheet: Boolean(opts.sheet),
    withClassic: opts.withClassic,
    withStudio: opts.withStudio,
    reference: study ? "studio" : "photograph",
    studioSet: opts.studioSet,
  });

  assert.equal(out.photoMetric, PHOTO_METRIC, "Restart the Cambium daemon for photo outline scoring");
  for (const r of out.results) {
    if (study) {
      assert.equal(r.reference, "studio", "Restart the gallery daemon for AI reference comparisons");
      process.stdout.write(`${r.species} · AI reference ${r.refSet} · seed ${r.seed} · ${r.parts}\n`);
      continue;
    }
    const l = r.liveProfile;
    const c = r.classicProfile;
    const rp = r.refProfile;
    process.stdout.write(
      `${r.species.padEnd(20)} ${String(r.ms).padStart(4)}ms  photo outline error=${r.photoErrorPercent === null ? "n/a" : r.photoErrorPercent.toFixed(1) + "%"}`
        + `  r/H=${l.rOverH.toFixed(2)}${c ? ` (Classic ${c.rOverH.toFixed(2)})` : ""}`
        + `  base/H=${l.baseOverH.toFixed(2)}${c ? ` (Classic ${c.baseOverH.toFixed(2)})` : ""}`
        + `  poro=${l.skyPorosity.toFixed(2)}${rp ? ` (studio ${rp.skyPorosity.toFixed(2)})` : ""}`
        + `  ctr=${l.canopyContrastRatio.toFixed(2)}`
        + `  wire=${(l.perimeterWireShare * 100).toFixed(1)}%\n`,
    );
  }
  if (opts.sheet && out.sheets?.length) {
    mkdirSync(dirname(opts.sheet), { recursive: true });
    for (let i = 0; i < out.sheets.length; i++) {
      const dest = batchPath(opts.sheet, i, out.sheets.length);
      writeFileSync(dest, Buffer.from(out.sheets[i].replace(/^data:image\/png;base64,/, ""), "base64"));
      process.stdout.write(`Wrote contact sheet: ${dest}\n`);
    }
  }
  if (opts.json) {
    mkdirSync(dirname(opts.json), { recursive: true });
    writeFileSync(opts.json, JSON.stringify(out.results, null, 2) + "\n");
  }
}

// Replay the geometry benchmark independently of both the tuner and the WebGPU camera.
async function measurePhotoSeeds(opts) {
  const { ALL_SPECIES } = await import("../src/species.ts");
  const { growCambiumTree } = await import("../src/cambium.ts");
  const seeds = [5, 37, 71, 113, 271, 457, 821, 1217];
  const names = opts.species ?? photoOutlines.map(p => p.name);
  const results = names.map(name => {
    const sp = ALL_SPECIES.find(sp => sp.name === name);
    const photo = outlineByName.get(name);
    assert.ok(sp && photo, `No traced photograph for "${name}"`);
    const size = { height: sp.height, crownRadius: sp.height * photo.crownRadius, crownBase: sp.height * photo.crownBase, trunkRadius: sp.trunkRadius };
    const errors = seeds.map(seed => photoOutlineErr(grownOutline8Az(growCambiumTree(sp, size, seed), photo.bands).bands, photo));
    const photoErrorPercent = errors.reduce((a, b) => a + b, 0) * 100 / seeds.length;
    process.stdout.write(`${name.padEnd(14)} ${photoErrorPercent.toFixed(2)}% outline error\n`);
    return { name, photo: photo.photo, seeds, errors, photoErrorPercent };
  });
  if (opts.json) {
    mkdirSync(dirname(opts.json), { recursive: true });
    writeFileSync(opts.json, JSON.stringify(results, null, 2) + "\n");
  }
}

async function runTune(opts) {
  const { ALL_SPECIES } = await import("../src/species.ts");
  const targetNames = [...new Set(opts.species ?? photoOutlines.map((photo) => photo.name))];
  assert.ok(targetNames.length > 0, "Select at least one species with a photograph outline");
  for (const name of targetNames) {
    assert.ok(ALL_SPECIES.some((sp) => sp.name === name && sp.architecture !== "palm"), `Unknown Cambium species: "${name}"`);
    assert.ok(outlineByName.has(name), `No photograph outline for "${name}"`);
  }

  const t0 = Date.now();
  const nWorkers = Math.min(opts.workers, targetNames.length);
  const buckets = Array.from({ length: nWorkers }, () => []);
  targetNames.forEach((n, i) => buckets[i % nWorkers].push(n));

  process.stdout.write(`Phase A: CPU multi-seed tuning (${targetNames.length} species, ${nWorkers} workers, ${opts.iters} iters)...\n`);
  const cpuBatches = await Promise.all(
    buckets.map(
      (speciesNames) =>
        new Promise((resolveW, rejectW) => {
          const w = new Worker(new URL(import.meta.url), {
            workerData: { mode: "cpu-tune", speciesNames, iters: opts.iters, topK: Math.max(1, opts.gpuTop) },
          });
          w.on("message", resolveW);
          w.on("error", rejectW);
        }),
    ),
  );
  const cpuRows = cpuBatches.flat();
  const cpuMs = Date.now() - t0;
  process.stdout.write(`Phase A complete in ${(cpuMs / 1000).toFixed(1)} s.\n`);

  const gpuAvailable = opts.gpuTop > 0 && (await isDaemonUp(opts.port));
  if (opts.gpuTop > 0 && !gpuAvailable) {
    assert.ok(!opts.write, "Start the photo-scoring daemon, or select --gpu-top 0 to write using CPU outlines only");
    process.stdout.write(`Photo-scoring daemon unavailable on :${opts.port}; using CPU outline error.\n`);
  } else if (gpuAvailable) {
    process.stdout.write(`Phase B: WebGPU photo outline scoring (up to ${opts.gpuTop} finalists plus the current tree per species).\n`);
  }

  // One plausible seed is insufficient to accept a crown. Compare each candidate
  // to the same current tree on every seed and keep the mean in the report.
  const renderSeeds = [7, 13, 29];
  const gpuPhotoError = async (species, code) => {
    let sum = 0;
    for (const seed of renderSeeds) {
      const res = await postJson(opts.port, "/eval", { species: [species], dnaBySpecies: { [species]: code }, apply: false, wind: 0, seed });
      assert.equal(res.photoMetric, PHOTO_METRIC, "Restart the Cambium daemon for photo outline scoring");
      const error = res.results[0]?.photoErrorPercent;
      if (!Number.isFinite(error)) return null;
      sum += error / 100;
    }
    return sum / renderSeeds.length;
  };

  const chosen = [];
  for (const row of cpuRows) {
    const baseline = gpuAvailable ? await gpuPhotoError(row.species, row.currentCode) : row.currentPhotoError;
    let best = { code: row.currentCode, cpuPhotoError: row.currentPhotoError };
    let bestError = baseline;
    for (const candidate of baseline === null ? [] : row.candidates) {
      const error = gpuAvailable ? await gpuPhotoError(row.species, candidate.code) : candidate.cpuPhotoError;
      if (error !== null && bestError !== null && error < bestError) {
        best = candidate;
        bestError = error;
      }
    }
    const improved = best.code !== row.currentCode;
    chosen.push({
      species: row.species,
      ...best,
      photoUrl: outlineByName.get(row.species).photo,
      metric: gpuAvailable ? "webgpu" : "cpu",
      seeds: gpuAvailable ? renderSeeds : [11, 42],
      photoErrorPercent: bestError === null ? null : bestError * 100,
      baselinePhotoErrorPercent: baseline === null ? null : baseline * 100,
      improved,
    });
    const summary = baseline === null ? "unscored" : `${(baseline * 100).toFixed(2)}% → ${(bestError * 100).toFixed(2)}%`;
    process.stdout.write(
      `  ${row.species.padEnd(20)} photo outline error ${summary}`
        + (improved ? "" : " (kept current DNA)") + "\n",
    );
  }

  const improved = chosen.filter((row) => row.improved);
  if (opts.write && improved.length > 0) {
    const speciesFile = resolve(TREES_DIR, "src/species.ts");
    let src = readFileSync(speciesFile, "utf8");
    for (const row of improved) {
      const re = new RegExp(`(name:\\s*"${escapeRegExp(row.species)}",[\\s\\S]{0,180}?\\bdna:\\s*")CDNA1-[A-Za-z0-9_-]+(")`);
      assert.ok(re.test(src), `Failed to locate dna field for species "${row.species}" in src/species.ts`);
      src = src.replace(re, `$1${row.code}$2`);
    }
    writeFileSync(speciesFile, src, "utf8");
    process.stdout.write(`Updated ${improved.length} CDNA1 genotypes in ${speciesFile}\n`);
    if (gpuAvailable) {
      const rel = await postJson(opts.port, "/reload", { clearClassic: false });
      process.stdout.write(`Reloaded live gallery daemon (${rel.reloadMs} ms)\n`);
    }
  }

  if (opts.json) {
    mkdirSync(dirname(opts.json), { recursive: true });
    writeFileSync(opts.json, JSON.stringify(chosen, null, 2) + "\n");
  }
}

if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCli(process.argv.slice(2));
  if (opts.cmd === "serve") {
    await startServer(opts.port, opts.cell);
  } else if (opts.cmd === "status") {
    const st = await postJson(opts.port, "/status");
    process.stdout.write(JSON.stringify(st, null, 2) + "\n");
  } else if (opts.cmd === "reload") {
    const out = await postJson(opts.port, "/reload", { clearClassic: !opts.keepClassic });
    process.stdout.write(`Reloaded in ${out.reloadMs} ms\n`);
  } else if (opts.cmd === "eval" || opts.cmd === "compare") {
    await runEval(opts);
  } else if (opts.cmd === "measure") {
    await measurePhotoSeeds(opts);
  } else if (opts.cmd === "tune") {
    await runTune(opts);
  } else if (opts.cmd === "stop") {
    await postJson(opts.port, "/stop");
    process.stdout.write("Stopped cambium-loop daemon.\n");
  } else {
    process.stderr.write(
      "Usage: node tools/cambium-loop.mjs <serve|status|reload|compare|eval|measure|tune|stop> [options]\n",
    );
    process.exit(1);
  }
}
