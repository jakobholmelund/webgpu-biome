#!/usr/bin/env node
// Automated 4-view reference measurement & WebGPU side-by-side calibration runner.
// Uses Vite dev server + Chrome over CDP (zero extra dependencies) and `lab/gallery.html?refs=1`.
//
// Usage:
//   node tools/calibrate-references.mjs --species "Oak,Plane,Scots pine" --wind 0 \
//     --json /tmp/calib.json --contact-sheet /tmp/calib.png
//   node tools/calibrate-references.mjs --priority --wind 12.5 --contact-sheet /tmp/wind.png
//   node tools/calibrate-references.mjs --all --json /tmp/all.json

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { readManifest, setsFor } from "../lab/referenceRow.ts";

const TREES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PRIORITY_SPECIES = [
  "Oak",
  "Plane",
  "Eucalyptus",
  "Scots pine",
  "Beech",
  "Silver birch",
  "Black alder",
  "Hawthorn",
  "Monterey cypress",
  "Monterey pine",
  "Aleppo pine",
  "Stone pine",
  "California sycamore",
  "Weeping willow",
];

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter(Boolean);

function parseArgs(argv) {
  let species = null;
  let wind = 0;
  let growthModel = "classic";
  let bare = false;
  let jsonOut = null;
  let sheetOut = null;
  let all = false;
  let priority = false;
  let headed = false;
  let timeoutMs = 120000;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--species" && argv[i + 1]) {
      const list = argv[++i]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      species = species ? [...species, ...list] : list;
    } else if (a === "--growth") {
      growthModel = argv[++i];
      if (!["classic", "seasonal", "cambium"].includes(growthModel)) {
        throw new Error("--growth requires classic, seasonal, or cambium");
      }
    } else if (a === "--bare") {
      bare = true;
    } else if (a === "--wind" && argv[i + 1]) {
      wind = Number(argv[++i]);
    } else if (a === "--json" && argv[i + 1]) {
      jsonOut = resolve(process.cwd(), argv[++i]);
    } else if (a === "--contact-sheet" && argv[i + 1]) {
      sheetOut = resolve(process.cwd(), argv[++i]);
    } else if (a === "--all") {
      all = true;
    } else if (a === "--priority") {
      priority = true;
    } else if (a === "--headed") {
      headed = true;
    } else if (a === "--timeout" && argv[i + 1]) {
      timeoutMs = Number(argv[++i]);
    }
  }
  return { species, wind, growthModel, bare, jsonOut, sheetOut, all, priority, headed, timeoutMs };
}

function findChrome() {
  for (const p of CHROME_CANDIDATES) if (existsSync(p)) return p;
  throw new Error(`No Chrome/Chromium binary found (tried: ${CHROME_CANDIDATES.join(", ")}). Set CHROME_PATH.`);
}

async function launchChromeCdp(chromePath, profileDir, headed = false) {
  mkdirSync(profileDir, { recursive: true });
  const proc = spawn(
    chromePath,
    [
      ...(headed ? [] : ["--headless=new"]),
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1440,980",
      "--enable-unsafe-webgpu",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      ...(headed ? ["--new-window"] : []),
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

function batchSheetPath(basePath, batchIndex, totalBatches) {
  if (totalBatches <= 1) return basePath;
  const ext = extname(basePath) || ".png";
  const stem = basePath.slice(0, basePath.length - ext.length);
  return `${stem}-${batchIndex + 1}${ext}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = readManifest(readFileSync(resolve(TREES_DIR, "lab/references/manifest.json"), "utf8"));
  const allModeSpecies = [];
  for (const r of Object.values(manifest.sets)) {
    if (Boolean(r.bare) === opts.bare && !r.ages && !allModeSpecies.includes(r.species)) allModeSpecies.push(r.species);
  }
  const targetSpecies = opts.species ?? (opts.all ? allModeSpecies : opts.priority ? PRIORITY_SPECIES : PRIORITY_SPECIES);

  const refMode = opts.bare ? "bare" : "leaf";
  const refBySpecies = {};
  for (const name of targetSpecies) {
    const sets = setsFor(manifest, name, refMode);
    if (sets.length > 0) {
      const pic = sets[0].pictures;
      refBySpecies[name] = {
        set: sets[0].set,
        tee: pic.get("tee")?.file ? `/lab/references/${pic.get("tee").file}` : null,
        fairway60: pic.get("60m")?.file ? `/lab/references/${pic.get("60m").file}` : null,
        under: pic.get("under")?.file ? `/lab/references/${pic.get("under").file}` : null,
        foot: pic.get("foot")?.file ? `/lab/references/${pic.get("foot").file}` : null,
      };
    } else {
      refBySpecies[name] = null;
    }
  }

  const profileDir = mkdtempSync(join(tmpdir(), "trees-calib-"));
  const server = await createServer({
    root: TREES_DIR,
    server: { port: 0, host: "127.0.0.1" },
    logLevel: "silent",
  });

  let chrome = null;
  try {
    await server.listen();
    const addr = server.httpServer.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const chromePath = findChrome();
    chrome = await launchChromeCdp(chromePath, profileDir, opts.headed);

    const firstSp = targetSpecies[0] ?? "Oak";
    const startUrl = `${baseUrl}/lab/gallery.html?refs=1&species=${encodeURIComponent(firstSp)}&wind=${opts.wind}&growth=${opts.growthModel}${opts.bare ? "&bare=1" : ""}`;
    const loadPromise = new Promise((resLoad) => {
      const off = chrome.on("Page.loadEventFired", () => {
        off();
        resLoad();
      });
    });
    await chrome.send("Page.navigate", { url: startUrl }, chrome.sessionId);
    await loadPromise;

    // Wait for window.__gallery to finish initializing WebGPU.
    const t0 = Date.now();
    while (true) {
      const state = await chrome.evalInPage(
        `(() => ({ ready: Boolean(window.__gallery), status: document.getElementById("gstatus-line")?.textContent ?? "" }))()`,
      );
      if (state.ready) break;
      if (state.status.startsWith("Failed:")) throw new Error(`Gallery failed to initialize: ${state.status}`);
      if (Date.now() - t0 > opts.timeoutMs) throw new Error(`Timed out waiting for __gallery (${state.status})`);
      await new Promise((r) => setTimeout(r, 150));
    }

    const payload = JSON.stringify({
      speciesList: targetSpecies,
      refBySpecies,
      wind: opts.wind,
      growthModel: opts.growthModel,
      bare: opts.bare,
      wantSheets: Boolean(opts.sheetOut),
    });

    const evalExpr = `(async () => {
      const cfg = ${payload};
      const cal = await import("/src/referenceCalibration.ts");
      const scMod = await import("/src/scans.ts");
      const byName = new Map(window.__gallery.species.map((s) => [s.name, s]));

      const decodeUrl = (url) => new Promise((resolveImg, rejectImg) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement("canvas");
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0);
          const id = ctx.getImageData(0, 0, c.width, c.height);
          resolveImg({ img, pixels: { width: c.width, height: c.height, data: id.data } });
        };
        img.onerror = () => rejectImg(new Error("Failed to load " + url));
        img.src = url;
      });

      const results = [];
      const rowCanvases = [];
      for (const spName of cfg.speciesList) {
        const sp = byName.get(spName);
        if (!sp) throw new Error("Unknown species: " + spName);
        const look = scMod.SCAN_LOOKS[spName];
        window.__gallery.forget();
        const out = await window.__gallery.render({ refs: true, bare: cfg.bare, look: "real", growthModel: cfg.growthModel, wind: cfg.wind, species: [spName] });
        const byView = new Map(out.cells.map((c) => [c.view, c]));

        const liveDecoded = {};
        for (const [galView, key] of [["tee25", "tee"], ["fairway60", "fairway60"], ["up", "under"], ["foot", "foot"]]) {
          const cell = byView.get(galView);
          if (cell) liveDecoded[key] = await decodeUrl(cell.dataURL);
        }
        const liveProfile = cal.extractReferenceProfile({
          tee: liveDecoded.tee?.pixels,
          fairway60: liveDecoded.fairway60?.pixels,
          under: liveDecoded.under?.pixels,
          foot: liveDecoded.foot?.pixels,
        });

        const refSpec = cfg.refBySpecies[spName];
        const refDecoded = {};
        let refProfile = null;
        let comparison = null;
        let suggestion = null;
        if (refSpec) {
          for (const key of ["tee", "fairway60", "under", "foot"]) {
            if (refSpec[key]) refDecoded[key] = await decodeUrl(refSpec[key]);
          }
          if (refDecoded.tee || refDecoded.fairway60) {
            refProfile = cal.extractReferenceProfile({
              tee: refDecoded.tee?.pixels,
              fairway60: refDecoded.fairway60?.pixels,
              under: refDecoded.under?.pixels,
              foot: refDecoded.foot?.pixels,
            });
            comparison = cal.compareProfiles(refProfile, liveProfile);
            suggestion = look ? cal.suggestCalibrationPatch(sp, look, refProfile, liveProfile) : null;
          }
        }

        results.push({
          species: spName,
          wind: cfg.wind,
          refSet: refSpec?.set ?? null,
          refProfile,
          liveProfile,
          comparison,
          suggestion,
        });

        if (cfg.wantSheets) {
          const colW = [540, 540, 200, 200];
          const gap = 8;
          const pad = 12;
          const rowH = 304;
          const headH = 44;
          const rowLabels = 20;
          const sheetW = pad * 2 + colW.reduce((a, b) => a + b, 0) + gap * 3;
          const sheetH = headH + rowH * 2 + rowLabels * 2 + gap * 3;
          const c = document.createElement("canvas");
          c.width = sheetW;
          c.height = sheetH;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#efe9dc";
          ctx.fillRect(0, 0, sheetW, sheetH);

          // Species header summary
          ctx.fillStyle = "#1d241c";
          ctx.font = "bold 16px system-ui, -apple-system, sans-serif";
          const scoreTxt = comparison ? ("score=" + comparison.score.toFixed(2)) : "no-ref";
          const topLine = spName + "  |  wind=" + cfg.wind + " m/s  |  " + scoreTxt
            + "  |  live r/H=" + liveProfile.rOverH.toFixed(2)
            + (refProfile ? (" (ref " + refProfile.rOverH.toFixed(2) + ")") : "")
            + "  base/H=" + liveProfile.baseOverH.toFixed(2)
            + (refProfile ? (" (ref " + refProfile.baseOverH.toFixed(2) + ")") : "")
            + "  poro=" + liveProfile.skyPorosity.toFixed(2)
            + (refProfile ? (" (ref " + refProfile.skyPorosity.toFixed(2) + ")") : "");
          ctx.fillText(topLine, pad, 20);

          ctx.fillStyle = "#485144";
          ctx.font = "12px ui-monospace, SFMono-Regular, monospace";
          const subLine = "wire=" + (liveProfile.perimeterWireShare * 100).toFixed(1) + "%"
            + "  canopyCtr=" + liveProfile.canopyContrastRatio.toFixed(2)
            + "  gndCtr=" + liveProfile.groundShadowContrast.toFixed(2)
            + "  bark=" + liveProfile.lowerBarkHex + (refProfile ? ("/" + refProfile.lowerBarkHex) : "")
            + (comparison && comparison.issues.length ? ("  |  " + comparison.issues.slice(0, 3).join("; ")) : "  |  OK");
          ctx.fillText(subLine, pad, 38);

          const drawRow = (yTop, title, imgsByKey) => {
            ctx.fillStyle = "#3c4338";
            ctx.font = "bold 11px system-ui, -apple-system, sans-serif";
            ctx.fillText(title, pad, yTop + 14);
            const yImg = yTop + rowLabels;
            let x = pad;
            const keys = ["tee", "fairway60", "under", "foot"];
            for (let k = 0; k < 4; k++) {
              const w = colW[k];
              const entry = imgsByKey[keys[k]];
              ctx.fillStyle = "#d9d2c2";
              ctx.fillRect(x, yImg, w, rowH);
              if (entry) {
                const iw = entry.img.naturalWidth;
                const ih = entry.img.naturalHeight;
                const scale = Math.max(w / iw, rowH / ih);
                const sw = w / scale;
                const sh = rowH / scale;
                const sx = (iw - sw) * 0.5;
                const sy = (ih - sh) * 0.5;
                ctx.drawImage(entry.img, sx, sy, sw, sh, x, yImg, w, rowH);
              } else {
                ctx.fillStyle = "#6b6e64";
                ctx.font = "12px system-ui, sans-serif";
                ctx.fillText("no picture", x + 12, yImg + 24);
              }
              x += w + gap;
            }
          };

          drawRow(headH, "REFERENCE (" + (refSpec?.set ?? "none") + ")", refDecoded);
          const modelLabel = cfg.growthModel !== "classic" ? cfg.growthModel + ", " : "";
          const bareLabel = cfg.bare ? "bare, " : "";
          drawRow(headH + rowLabels + rowH + gap, "LIVE WebGPU (" + modelLabel + bareLabel + "wind=" + cfg.wind + " m/s)", liveDecoded);
          rowCanvases.push(c);
        }
      }

      const sheets = [];
      if (cfg.wantSheets) {
        const batchSize = 4;
        for (let b = 0; b < rowCanvases.length; b += batchSize) {
          const slice = rowCanvases.slice(b, b + batchSize);
          const totalW = slice[0].width;
          const totalH = slice.reduce((s, c) => s + c.height, 0) + (slice.length - 1) * 10;
          const outC = document.createElement("canvas");
          outC.width = totalW;
          outC.height = totalH;
          const ctx = outC.getContext("2d");
          ctx.fillStyle = "#e2dccd";
          ctx.fillRect(0, 0, totalW, totalH);
          let y = 0;
          for (const rc of slice) {
            ctx.drawImage(rc, 0, y);
            y += rc.height + 10;
          }
          sheets.push(outC.toDataURL("image/png"));
        }
      }

      return { results, sheets };
    })()`;

    const out = await chrome.evalInPage(evalExpr);

    if (opts.jsonOut) {
      mkdirSync(dirname(opts.jsonOut), { recursive: true });
      const model = opts.growthModel !== "classic" ? { growthModel: opts.growthModel } : {};
      writeFileSync(opts.jsonOut, JSON.stringify({ ...model, ...(opts.bare ? { bare: true } : {}), wind: opts.wind, species: out.results }, null, 2) + "\n");
      process.stdout.write(`Wrote JSON metrics: ${opts.jsonOut}\n`);
    }

    if (opts.sheetOut && out.sheets.length > 0) {
      mkdirSync(dirname(opts.sheetOut), { recursive: true });
      for (let i = 0; i < out.sheets.length; i++) {
        const dest = batchSheetPath(opts.sheetOut, i, out.sheets.length);
        const b64 = out.sheets[i].replace(/^data:image\/png;base64,/, "");
        writeFileSync(dest, Buffer.from(b64, "base64"));
        process.stdout.write(`Wrote contact sheet: ${dest}\n`);
      }
    }

    // Concise tabular summary to stdout.
    for (const r of out.results) {
      const score = r.comparison ? r.comparison.score.toFixed(2) : "n/a ";
      const refR = r.refProfile ? r.refProfile.rOverH.toFixed(2) : "n/a ";
      const refB = r.refProfile ? r.refProfile.baseOverH.toFixed(2) : "n/a ";
      const refP = r.refProfile ? r.refProfile.skyPorosity.toFixed(2) : "n/a ";
      const l = r.liveProfile;
      const iss = r.comparison?.issues?.join("; ") || "OK";
      process.stdout.write(
        `${r.species.padEnd(20)} score=${score} r/H=${l.rOverH.toFixed(2)}(ref ${refR}) base=${l.baseOverH.toFixed(2)}(ref ${refB}) poro=${l.skyPorosity.toFixed(2)}(ref ${refP}) wire=${(l.perimeterWireShare * 100).toFixed(1)}% ctr=${l.canopyContrastRatio.toFixed(2)} gnd=${l.groundShadowContrast.toFixed(2)} | ${iss}\n`,
      );
    }
  } finally {
    if (chrome) {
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
    }
    await server.close();
    rmSync(profileDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
