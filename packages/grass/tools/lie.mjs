#!/usr/bin/env node
// A ball resting in rough, pictured and measured in the lab (lab/index.html) in headless Chrome: how a game's
// lie camera sees it, and a side view with the grass more than 2 cm before the ball cut away.
//
//   node tools/lie.mjs <dev server url> --out <dir> [--tall 0.035] [--showing 0.59] [--down 29] [--headed]
//
// For each view it draws the ball given to the grass (`setThings`, as a game gives it) and, for comparison,
// the ball not given to it (leaves stand as they grow, through the ball too), and saves the pictures. Then it
// draws each again with the ball in a flat colour to measure:
// - pit: how much darker the band round the ball's lower half (a quarter of its radius wide on the picture) is
//   than the grass further out: an empty ring round a ball shows the stand's dark depths. `dark`: the share of
//   the band under 55% of the grass further out.
// - hidden: how far up the ball (a share of its height, from the bottom) the leaves before it reach, where
//   half of a row of the ball is hidden. A lie with 59% showing hides 0.41 in the side view.
// - through: picture pixels where a leaf is inside the ball: the ball's near side shows there, but its far
//   side, drawn alone, is hidden. 0 is no leaf through the ball.
// The dev server is the package's own (`pnpm dev`). `--headed` opens a window instead (only when asked).

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const outDir = flag("--out", null);
const ask = {
  tall: Number(flag("--tall", "0.035")),
  showing: Number(flag("--showing", "0.59")),
  down: Number(flag("--down", "29")),
  density: Number(flag("--density", "2")),
};
const headed = args.includes("--headed");
const [base] = args.filter((a) => !a.startsWith("--"));
if (!base || !outDir) {
  console.error("usage: node tools/lie.mjs <dev server url> --out <dir> [--tall m] [--showing 0..1] [--down degrees] [--density n] [--headed]");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = mkdtempSync(join(tmpdir(), "grass-lie-"));
const proc = spawn(
  chrome,
  [
    ...(headed ? [] : ["--headless=new"]),
    "--mute-audio",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=900,900",
    "--force-device-scale-factor=1",
    "--enable-unsafe-webgpu",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const wsUrl = await new Promise((resolve, reject) => {
  let err = "";
  const timer = setTimeout(() => reject(new Error("Chrome did not open DevTools within 15 s")), 15000);
  proc.stderr.on("data", (c) => {
    err += c;
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  });
});
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const pending = new Map();
const errors = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(String(ev.data));
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message));
    else p.resolve(msg.result);
  } else if (msg.method === "Runtime.exceptionThrown") {
    errors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
  } else if (msg.method === "Runtime.consoleAPICalled" && (msg.params.type === "error" || msg.params.type === "warning")) {
    errors.push(msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
const { targetInfos } = await send("Target.getTargets");
const target = targetInfos.find((t) => t.type === "page");
const { sessionId } = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
await send("Runtime.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);
await send("Page.navigate", { url: `${base.replace(/\/$/, "")}/lab/index.html?scene=ball-in-the-rough&fresh&quiet` }, sessionId);
const evalPage = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const started = Date.now();
while (!(await evalPage("!!window.__grassLab"))) {
  if (Date.now() - started > 120000) throw new Error("the lab did not start within 120 s");
  await new Promise((r) => setTimeout(r, 100));
}
// (From asking for the page to its first picture drawn, shaders made and all.)
await evalPage("(async () => { const l = window.__grassLab; l.frame(1); await l.renderer.backend.device.queue.onSubmittedWorkDone(); })()");
const firstMs = Date.now() - started;

// (In the page: everything below runs there, as one function given the ask.)
const inPage = async (ask) => {
  const lab = window.__grassLab;
  const src = await import("/src/index.ts");
  const R = 0.021335;
  const rough = src.TURF_SPECIES[4];
  await lab.applyMcpPayload({ species: { ...rough, height: ask.tall, heightCap: true, density: ask.density }, sun: [140, 36], wind: [90, 0] });
  const canvas = lab.renderer.domElement;
  const ballMat = lab.ball.material;
  const kept = ballMat.colorNode;
  const flat = (on, backOnly = false) => {
    ballMat.colorNode = on ? null : kept;
    ballMat.color.setRGB(1, 0, 1);
    ballMat.side = backOnly ? 1 : 0;
    ballMat.needsUpdate = true;
  };
  const grab = async (png) => {
    lab.frame(3);
    await new Promise((r) => setTimeout(r, 30));
    lab.frame(1);
    if (png) return canvas.toDataURL("image/png");
    const c = document.createElement("canvas");
    c.width = canvas.width;
    c.height = canvas.height;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(canvas, 0, 0);
    return g.getImageData(0, 0, c.width, c.height);
  };
  const isBall = (d, i) => d[i] > 150 && d[i + 2] > 150 && d[i + 1] < 110;

  const VIEWS = {
    // As a game's lie camera: looking down at the ball from a little way off.
    lie: { ahead: 0.12, down: ask.down, fov: 24, cut: 0 },
    // From the side, level with the ball's middle, the grass more than 2 cm before it cut away.
    side: { ahead: 0.16, down: 0, fov: 24, cut: 0.02 },
  };
  const out = { views: {}, ms: {} };
  // (A frame's time with the ball given, waited for on the card.)
  {
    const device = lab.renderer.backend.device;
    const mid = src.thingMiddleFor(ask.tall, R, ask.showing);
    Object.assign(lab.view, { x: 14, z: -6, yaw: -0.9, fov: 24, eye: mid + 0.12 * Math.tan((ask.down * Math.PI) / 180), pitch: (-ask.down * Math.PI) / 180 });
    lab.setBall({ ahead: 0.12, showing: ask.showing, uncover: 0 });
    for (let i = 0; i < 10; i++) {
      lab.frame(1);
      await device.queue.onSubmittedWorkDone();
    }
    const t0 = performance.now();
    for (let i = 0; i < 40; i++) {
      lab.frame(1);
      await device.queue.onSubmittedWorkDone();
    }
    out.ms.frame = Number(((performance.now() - t0) / 40).toFixed(2));
  }
  for (const [name, v] of Object.entries(VIEWS)) {
    const mid = src.thingMiddleFor(ask.tall, R, ask.showing);
    Object.assign(lab.view, { x: 14, z: -6, yaw: -0.9, fov: v.fov, eye: mid + v.ahead * Math.tan((v.down * Math.PI) / 180), pitch: (-v.down * Math.PI) / 180 });
    lab.cutAway.near = v.cut > 0 ? Math.max(0.02, v.ahead - R - v.cut) : 0.02;
    lab.setBall({ ahead: v.ahead, showing: ask.showing, uncover: 0 });
    const res = {};
    for (const given of [true, false]) {
      lab.placeBall();
      if (!given) lab.grass.setThings([]);
      const key = given ? "given" : "free";
      lab.show.tufts = lab.show.fineLeaves = true;
      flat(false);
      const picture = await grab(true);
      const pic = await grab(false);
      flat(true);
      const mask = await grab(false);
      flat(true, true);
      const back = await grab(false);
      lab.show.tufts = lab.show.fineLeaves = false;
      flat(true);
      const bare = await grab(false);
      lab.show.tufts = lab.show.fineLeaves = true;
      flat(false);
      const W = mask.width;
      const H = mask.height;
      const m = mask.data;
      const b = back.data;
      const s = bare.data;
      // The ball's whole outline, from the picture with no leaves.
      let n = 0;
      let cx = 0;
      let cy = 0;
      let top = H;
      let bottom = -1;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (!isBall(s, (y * W + x) * 4)) continue;
          n++;
          cx += x;
          cy += y;
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
      cx /= Math.max(n, 1);
      cy /= Math.max(n, 1);
      const rPx = Math.sqrt(n / Math.PI);
      // The pit: the band outside the outline, below the ball's middle, a quarter of its radius wide, against
      // the grass further out (one and a half to two radii out, below the middle too): how much darker it is.
      const band = rPx * 0.25;
      const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      let ring = 0;
      let ringLum = 0;
      let ringDark = 0;
      let far = 0;
      let farLum = 0;
      const ringPx = [];
      for (let y = Math.floor(cy); y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          if (isBall(s, i)) continue;
          const dist = Math.hypot(x - cx, y - cy) / rPx;
          if (dist >= 1 + 0.5 / rPx && dist <= 1.25) {
            ring++;
            const l = lum(pic.data, i);
            ringLum += l;
            ringPx.push(l);
          } else if (dist >= 1.5 && dist <= 2) {
            far++;
            farLum += lum(pic.data, i);
          }
        }
      }
      farLum /= Math.max(far, 1);
      ringLum /= Math.max(ring, 1);
      for (const l of ringPx) if (l < farLum * 0.55) ringDark++;
      let through = 0;
      let seen = 0;
      const rows = new Map();
      for (let y = top; y <= bottom; y++) {
        let all = 0;
        let vis = 0;
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          if (!isBall(s, i)) continue;
          all++;
          if (isBall(m, i)) {
            vis++;
            seen++;
            if (!isBall(b, i)) through++;
          }
        }
        rows.set(y, all ? vis / all : 0);
      }
      // How far up the ball's outline the leaves reach: from the bottom, the first row more than half seen.
      let hiddenTo = bottom;
      for (let y = bottom; y >= top; y--) {
        if ((rows.get(y) ?? 0) > 0.5) {
          hiddenTo = y;
          break;
        }
      }
      res[key] = {
        ballPx: n,
        seenShare: Number((seen / Math.max(n, 1)).toFixed(3)),
        pit: Number((1 - ringLum / Math.max(farLum, 1)).toFixed(3)),
        dark: Number((ringDark / Math.max(ring, 1)).toFixed(3)),
        hidden: Number(((bottom - hiddenTo) / Math.max(1, bottom - top)).toFixed(3)),
        through,
        picture,
      };
    }
    out.views[name] = res;
  }
  lab.cutAway.near = 0.02;
  return out;
};

const result = await evalPage(`(${inPage.toString()})(${JSON.stringify(ask)})`);
const summary = {};
for (const [view, byKey] of Object.entries(result.views)) {
  for (const [key, r] of Object.entries(byKey)) {
    writeFileSync(join(outDir, `${view}-${key}.png`), Buffer.from(r.picture.split(",")[1], "base64"));
    delete r.picture;
    summary[`${view} ${key}`] = r;
  }
}
console.table(summary);
result.ms.first = firstMs;
console.log(`first picture ${firstMs} ms after asking for the page, then ${result.ms.frame} ms a frame`);
writeFileSync(join(outDir, "measures.json"), JSON.stringify({ ask, ms: result.ms, summary, errors }, null, 2));
if (errors.length) console.log("console errors:", errors.slice(0, 5));
ws.close();
proc.kill();
try {
  rmSync(profile, { recursive: true, force: true });
} catch {
  // Chrome may still hold it.
}
