#!/usr/bin/env node
// Runs the lab's hole-change bench (lab/holes.html) in headless Chrome and prints what it logs: a page that is
// not hidden, so its frames come when they should (a hidden pane draws one every second or two).
//
//   node tools/holes.mjs <dev server url> [query]
//   node tools/holes.mjs http://127.0.0.1:5711 "course=c01&holes=1-6&lib=base"
//
// The dev server is the package's own (`pnpm dev`), started with GALLERY_OUT if the bench should keep its
// results and pictures. `--headed` opens a window instead (only when asked: never steal focus otherwise).

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const headed = args.includes("--headed");
const [base, query = ""] = args.filter((a) => !a.startsWith("--"));
if (!base) {
  console.error("usage: node tools/holes.mjs <dev server url> [query] [--headed]");
  process.exit(2);
}
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = mkdtempSync(join(tmpdir(), "trees-holes-"));
const proc = spawn(
  chrome,
  [
    ...(headed ? [] : ["--headless=new"]),
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1100,900",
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
const listeners = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(String(ev.data));
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message));
    else p.resolve(msg.result);
  } else for (const fn of listeners) fn(msg);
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
let finished = false;
listeners.push((msg) => {
  if (msg.method === "Runtime.consoleAPICalled" && msg.sessionId === sessionId) {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
    console.log(text);
    if (text === "done" || text.startsWith("failed:")) finished = true;
  }
  if (msg.method === "Runtime.exceptionThrown" && msg.sessionId === sessionId) {
    console.log("exception:", msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
  }
});
await send("Runtime.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);
await send("Page.navigate", { url: `${base.replace(/\/$/, "")}/lab/holes.html?${query}` }, sessionId);
const started = Date.now();
while (!finished && Date.now() - started < 30 * 60 * 1000) await new Promise((r) => setTimeout(r, 250));
ws.close();
proc.kill();
try {
  rmSync(profile, { recursive: true, force: true });
} catch {
  // Chrome may still hold it.
}
process.exit(finished ? 0 : 1);
