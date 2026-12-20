import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { readManifest, setsFor } from "../../lab/referenceRow.ts";
import { ALL_SPECIES } from "../../src/index.ts";
import { extractReferenceProfile, resizePixels } from "../../src/referenceCalibration.ts";

const treesRoot = join(import.meta.dirname, "../..");
const refsDir = join(treesRoot, "lab/references");
const manifest = readManifest(fs.readFileSync(join(refsDir, "manifest.json"), "utf8"));

function referencesOf(name) {
  const pics = {};
  for (const [mode, keys] of [
    ["leaf", { tee25: "tee", fairway60: "60m", up: "under", foot: "foot" }],
    ["bare", { wood: "tee", below: "under" }],
  ]) {
    const set = setsFor(manifest, name, mode)[0];
    for (const [view, k] of Object.entries(keys)) {
      const file = set?.pictures.get(k)?.file;
      if (file) pics[view] = file;
    }
  }
  return pics;
}

const lumOf = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

function extractBands10(rawPx, rCap, catBase, specName) {
  const px = resizePixels(rawPx, 240);
  const { width: W, height: H, data } = px;
  let sr = 0, sg = 0, sb = 0, sc = 0;
  for (let y = 0; y < Math.max(4, Math.floor(H * 0.1)); y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (lumOf(data[i], data[i + 1], data[i + 2]) > 0.36 && data[i + 2] >= data[i] * 0.86) {
        sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; sc++;
      }
    }
  }
  if (sc > 0) { sr /= sc; sg /= sc; sb /= sc; } else { sr = 170; sg = 195; sb = 225; }
  const sLum = lumOf(sr, sg, sb);

  let horizonY = Math.floor(H * 0.72);
  for (let y = Math.floor(H * 0.35); y < Math.floor(H * 0.88); y++) {
    let skyCols = 0;
    for (let x = 0; x < W; x += 2) {
      const i = (y * W + x) * 4;
      if (Math.hypot(data[i] - sr, data[i + 1] - sg, data[i + 2] - sb) < 55) skyCols++;
    }
    if (skyCols < (W / 2) * 0.08) { horizonY = y; break; }
  }

  let turfR = 95, turfG = 118, turfB = 60, tc = 0;
  let tR = 0, tG = 0, tB = 0;
  for (let y = Math.min(H - 2, horizonY + 4); y < Math.min(H, horizonY + Math.round(H * 0.18)); y++) {
    for (let x = 0; x < W; x++) {
      if (Math.abs(x - W * 0.5) < W * 0.2) continue;
      const i = (y * W + x) * 4;
      if (data[i + 1] >= data[i] * 0.96 && data[i + 1] > data[i + 2] * 1.08) {
        tR += data[i]; tG += data[i + 1]; tB += data[i + 2]; tc++;
      }
    }
  }
  if (tc > 10) { turfR = tR / tc; turfG = tG / tc; turfB = tB / tc; }
  const turfLum = lumOf(turfR, turfG, turfB);

  const cls = new Uint8Array(W * H); // 0=sky, 1=foliage, 2=bark, 3=turf
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const i = idx * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const l = lumOf(r, g, b);
      const skyDist = Math.hypot(r - sr, g - sg, b - sb);
      const isSky = (skyDist < 42 && l > 0.34) || (y < horizonY && b >= g * 0.92 && b >= r * 0.88 && l > sLum * 0.72);
      if (isSky && !(g > r + 14 && g > b + 12)) { cls[idx] = 0; continue; }
      if (y >= horizonY) {
        const turfDist = Math.hypot(r - turfR, g - turfG, b - turfB);
        const sameHue = Math.abs(g / Math.max(1, r) - turfG / Math.max(1, turfR)) < 0.18 && g > b * 1.12;
        if (turfDist < 32 || (sameHue && (l >= turfLum * 0.72 || (Math.abs(x - W * 0.5) > W * 0.035 && l >= turfLum * 0.25 && turfDist < 95)))) {
          cls[idx] = 3; continue;
        }
      }
      cls[idx] = ((g > r * 0.88 && g > b * 1.04) || (r > b * 1.18 && g > b * 1.12 && l > 0.12 && l < 0.78)) && l < 0.78 ? 1 : 2;
    }
  }

  const subject = new Uint8Array(W * H);
  const visited = new Uint8Array(W * H);
  const queue = new Int32Array(W * H);
  for (let y = 0; y < Math.max(4, horizonY - 2); y++) {
    for (let x = Math.floor(W * 0.30); x < Math.ceil(W * 0.70); x++) {
      const start = y * W + x;
      if (visited[start] || (cls[start] !== 1 && cls[start] !== 2)) continue;
      let head = 0, tail = 0, minY = H, touchSide = false;
      queue[tail++] = start;
      visited[start] = 1;
      const comp = [];
      while (head < tail) {
        const cur = queue[head++];
        comp.push(cur);
        const cy = Math.floor(cur / W), cx = cur - cy * W;
        if (cy < minY) minY = cy;
        if ((cx <= 1 || cx >= W - 2) && cy >= horizonY - Math.round(H * 0.08)) touchSide = true;
        for (let dy = -2; dy <= 2; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= Math.min(H, horizonY + Math.round(H * 0.18))) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= W) continue;
            const ni = ny * W + nx;
            if (visited[ni] || (cls[ni] !== 1 && cls[ni] !== 2)) continue;
            if (ny >= horizonY - Math.round(H * 0.10) && Math.abs(nx - W * 0.5) > W * 0.32) continue;
            visited[ni] = 1;
            queue[tail++] = ni;
          }
        }
      }
      if (comp.length >= 24 && (!touchSide || minY < horizonY * 0.65)) {
        for (const p of comp) subject[p] = 1;
      }
    }
  }

  let subjCount = 0;
  for (let i = 0; i < subject.length; i++) subjCount += subject[i];
  if (subjCount < 30) {
    for (let y = 0; y < Math.min(H, horizonY + 4); y++) {
      for (let x = Math.floor(W * 0.25); x < Math.ceil(W * 0.75); x++) {
        const idx = y * W + x;
        if (cls[idx] === 1 || cls[idx] === 2) subject[idx] = 1;
      }
    }
  }

  let topY = H - 1, maxY = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (subject[y * W + x]) {
        if (y < topY) topY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const footY = Math.min(Math.floor(H * 0.9), Math.max(topY + 12, horizonY + Math.round(H * 0.06), maxY));
  const treePxH = Math.max(16, footY - topY);

  const trunkXs = [], trunkRuns = [];
  for (let y = Math.max(topY, horizonY - 4); y <= footY; y++) {
    let runStart = -1, bestLen = 0, bestMid = W * 0.5;
    for (let x = Math.floor(W * 0.36); x <= Math.ceil(W * 0.64); x++) {
      const idx = y * W + x;
      const hit = (subject[idx] || cls[idx] === 2) && cls[idx] !== 0 && cls[idx] !== 3 && lumOf(data[idx * 4], data[idx * 4 + 1], data[idx * 4 + 2]) < 0.48;
      if (hit) {
        if (runStart < 0) runStart = x;
      } else if (runStart >= 0) {
        const len = x - runStart;
        if (len > bestLen && len < W * 0.14) { bestLen = len; bestMid = (runStart + x - 1) * 0.5; }
        runStart = -1;
      }
    }
    if (bestLen > 0) { trunkXs.push(bestMid); trunkRuns.push(bestLen); }
  }
  trunkXs.sort((a, b) => a - b);
  trunkRuns.sort((a, b) => a - b);
  const trunkCx = Math.round(trunkXs.length ? trunkXs[trunkXs.length >> 1] : W * 0.5);
  const trunkW = trunkRuns.length ? trunkRuns[trunkRuns.length >> 1] : Math.max(1, treePxH * 0.025);

  const bandRows = Array.from({ length: 10 }, () => []);
  const capPx = Math.min(W * 0.47, rCap * treePxH);
  const gapTol = Math.max(4, Math.round(W * 0.045));
  for (let y = topY; y <= footY; y++) {
    const b = Math.max(0, Math.min(9, Math.floor(((footY - y) / treePxH) * 10)));
    const rowYRel = (footY - y) / treePxH;
    const belowCrown = rowYRel < Math.max(0, catBase * 0.72) && y >= horizonY - Math.round(H * 0.06);
    const xLim = belowCrown ? Math.min(capPx, Math.max(6, treePxH * 0.12)) : capPx;
    let lReach = 0, rReach = 0, gap = 0;
    for (let dx = 1; dx <= xLim; dx++) {
      const x = trunkCx - dx;
      if (x < 0) break;
      if (subject[y * W + x]) { lReach = dx; gap = 0; }
      else if (++gap > gapTol && dx > Math.max(8, treePxH * 0.08)) break;
    }
    gap = 0;
    for (let dx = 1; dx <= xLim; dx++) {
      const x = trunkCx + dx;
      if (x >= W) break;
      if (subject[y * W + x]) { rReach = dx; gap = 0; }
      else if (++gap > gapTol && dx > Math.max(8, treePxH * 0.08)) break;
    }
    const hw = Math.min(rCap, ((lReach + rReach) * 0.5) / treePxH);
    if (hw > 0 || y >= footY - 4) bandRows[b].push(hw);
  }
  const bands10 = bandRows.map((arr) => {
    if (!arr.length) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    return +sorted[Math.floor(sorted.length * 0.85)].toFixed(4);
  });
  for (let b = 1; b < 9; b++) {
    if (bands10[b] === 0 && bands10[b - 1] > 0 && bands10[b + 1] > 0) {
      bands10[b] = +((bands10[b - 1] + bands10[b + 1]) * 0.5).toFixed(4);
    }
  }
  const rOverH = +Math.max(0.08, Math.min(rCap, Math.max(...bands10))).toFixed(4);
  const bareDbh = +Math.max(0.025, Math.min(0.092, trunkW / treePxH)).toFixed(4);
  if (rOverH <= 0.08) console.warn(`Warning narrow ${specName}: rOverH=${rOverH}`);
  return { bands10, rOverH, bareDbh };
}

const mime = { ".html": "text/html; charset=utf-8", ".avif": "image/avif", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png" };
const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  if (urlPath === "/decode.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<!DOCTYPE html><html><body><script>window.decodeUrl = async (u) => { const im = new Image(); im.src = u; await im.decode(); const c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const ctx = c.getContext("2d"); ctx.drawImage(im, 0, 0); const id = ctx.getImageData(0, 0, im.width, im.height); const blob = await new Response(new Blob([id.data]).stream().pipeThrough(new CompressionStream("gzip"))).blob(); const b64 = await new Promise((ok, fail) => { const fr = new FileReader(); fr.onload = () => ok(fr.result.split(",")[1]); fr.onerror = fail; fr.readAsDataURL(blob); }); return { width: im.width, height: im.height, b64 }; };</script></body></html>');
    return;
  }
  const fsPath = join(refsDir, urlPath.slice(1));
  if (!fs.existsSync(fsPath)) { res.writeHead(404); res.end("Not found"); return; }
  res.writeHead(200, { "Content-Type": mime[extname(fsPath)] || "application/octet-stream" });
  fs.createReadStream(fsPath).pipe(res);
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const userData = fs.mkdtempSync(join(tmpdir(), "r48-photo-targets-"));
const chrome = spawn(
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ["--headless=new", "--mute-audio", "--remote-debugging-port=0", `--user-data-dir=${userData}`, "--no-first-run", "--disable-gpu-sandbox", "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"] },
);

let cdp;
const targets = {};
try {
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const onData = (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { chrome.stderr.off("data", onData); resolve(m[1]); }
    };
    chrome.stderr.on("data", onData);
    setTimeout(() => reject(new Error("Chrome timeout")), 15000);
  });
  const bWs = new WebSocket(wsUrl);
  await new Promise((r) => bWs.addEventListener("open", r, { once: true }));
  let msgId = 0;
  const rpc = (ws, method, params = {}) => new Promise((resolve, reject) => {
    const id = ++msgId;
    const onMsg = (ev) => {
      const d = JSON.parse(ev.data);
      if (d.id === id) {
        ws.removeEventListener("message", onMsg);
        if (d.error) reject(new Error(d.error.message));
        else resolve(d.result);
      }
    };
    ws.addEventListener("message", onMsg);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const { targetInfos } = await rpc(bWs, "Target.getTargets");
  const pageTarget = targetInfos.find((t) => t.type === "page") ?? (await rpc(bWs, "Target.createTarget", { url: "about:blank" }));
  cdp = new WebSocket(wsUrl.replace(/\/devtools\/browser\/.*/, `/devtools/page/${pageTarget.targetId}`));
  await new Promise((r) => cdp.addEventListener("open", r, { once: true }));
  bWs.close();
  await rpc(cdp, "Page.enable");
  await rpc(cdp, "Runtime.enable");
  await rpc(cdp, "Page.navigate", { url: `http://127.0.0.1:${port}/decode.html` });
  await new Promise((r) => setTimeout(r, 400));

  const fetchPixels = async (file) => {
    const url = `http://127.0.0.1:${port}/${file}`;
    const res = await rpc(cdp, "Runtime.evaluate", { expression: `window.decodeUrl(${JSON.stringify(url)})`, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw Error(JSON.stringify(res.exceptionDetails));
    const { width, height, b64 } = res.result.value;
    return { width, height, data: new Uint8Array(gunzipSync(Buffer.from(b64, "base64"))) };
  };

  for (const sp of ALL_SPECIES) {
    if (sp.architecture === "palm") continue;
    const files = referencesOf(sp.name);
    if (!files.tee25 && !files.fairway60 && !files.wood) continue;
    const catR = sp.crownRadius / Math.max(0.5, sp.height);
    const catBase = sp.crownBase / Math.max(0.5, sp.height);
    if (files.tee25 || files.fairway60) {
      const refPix = {};
      if (files.tee25) refPix.tee = await fetchPixels(files.tee25);
      if (files.fairway60) refPix.fairway60 = await fetchPixels(files.fairway60);
      if (files.up) refPix.under = await fetchPixels(files.up);
      if (files.foot) refPix.foot = await fetchPixels(files.foot);
      const prof = extractReferenceProfile(refPix);
      const rCap = Math.min(1.30, Math.max(catR * 0.72, Math.min(prof.rOverH, catR * 1.32)));
      const macroForBands = refPix.fairway60 ?? refPix.tee;
      let { bands10, rOverH: bROverH } = extractBands10(macroForBands, rCap, catBase, sp.name);
      if (bands10.filter((v) => v > 0).length < 6 && refPix.tee && macroForBands !== refPix.tee) {
        ({ bands10, rOverH: bROverH } = extractBands10(refPix.tee, rCap, catBase, sp.name));
      }
      const rOverH = +Math.min(1.30, Math.max(catR * 0.78, Math.min(catR * 1.30, Math.max(prof.rOverH * 0.85, bROverH)))).toFixed(4);
      const baseOverH = +Math.min(0.75, Math.max(Math.max(0, catBase - 0.12), Math.min(catBase + 0.14, prof.baseOverH))).toFixed(4);
      const rawDbh = 2 * prof.trunkGirthOverH;
      const dbh = rawDbh >= 0.098
        ? +Math.min(0.092, Math.max(0.036, 0.038 + 0.055 * catR)).toFixed(4)
        : +Math.max(0.026, Math.min(0.092, rawDbh)).toFixed(4);
      targets[sp.name] = {
        bareOnly: false,
        rOverH,
        baseOverH,
        crownPeak: +prof.crownPeak.toFixed(4),
        crownRound: +prof.crownRound.toFixed(4),
        skyPorosity: +prof.skyPorosity.toFixed(4),
        trunkGirthOverH: +(dbh * 0.5).toFixed(4),
        dbh,
        bands10,
      };
    } else if (files.wood) {
      const woodPx = await fetchPixels(files.wood);
      const rCap = Math.min(1.25, catR * 1.32);
      const { bands10, rOverH, bareDbh } = extractBands10(woodPx, rCap, catBase, sp.name);
      const dbh = bareDbh >= 0.090 ? +Math.min(0.088, Math.max(0.038, 0.038 + 0.055 * catR)).toFixed(4) : bareDbh;
      targets[sp.name] = {
        bareOnly: true,
        rOverH: +Math.min(catR * 1.25, Math.max(catR * 0.8, rOverH)).toFixed(4),
        baseOverH: +catBase.toFixed(4),
        crownPeak: 0.45,
        crownRound: 2.0,
        skyPorosity: null,
        trunkGirthOverH: +(dbh * 0.5).toFixed(4),
        dbh,
        bands10,
      };
    }
    const row = targets[sp.name];
    assert.ok(row.rOverH > 0.05 && row.rOverH <= 1.35, `Bad rOverH for ${sp.name}: ${row.rOverH}`);
    assert.ok(row.bands10.every((v) => Number.isFinite(v) && v >= 0 && v <= 2.5) && Math.max(...row.bands10) > 0, `Bad bands10 for ${sp.name}`);
  }
} finally {
  if (cdp) cdp.close();
  chrome.kill();
  server.close();
  await new Promise((r) => setTimeout(r, 250));
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
}

assert.equal(Object.keys(targets).length, 47, `Expected 47 reference targets, got ${Object.keys(targets).length}`);
const outPath = join(import.meta.dirname, "photo-targets.json");
fs.writeFileSync(outPath, JSON.stringify(targets, null, 2) + "\n");
console.log(`Extracted ${Object.keys(targets).length} photo targets -> ${outPath}`);
for (const [name, t] of Object.entries(targets)) {
  console.log(`${name.padEnd(20)} bare=${String(t.bareOnly).padEnd(5)} r/H=${t.rOverH.toFixed(3)} base/H=${t.baseOverH.toFixed(3)} dbh=${t.dbh.toFixed(3)} poro=${t.skyPorosity ?? "—"} b10=[${t.bands10.map((x) => x.toFixed(2)).join(",")}]`);
}
