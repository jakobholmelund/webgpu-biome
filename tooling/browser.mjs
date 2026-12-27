// The one way a check opens a browser: a clean tab in a headless Chrome that every check on this machine shares.
//
//   import { openPage } from "./browser.mjs";
//   const page = await openPage({ name: "grass smoke", width: 1280, height: 960 });
//   try {
//     await page.navigate(url);
//     const n = await page.evalJs("return document.images.length");
//   } finally {
//     await page.close();
//   }
//
// What it does that a Chrome of one's own does not:
//   - Chrome stays open between checks (it closes after some idle minutes), so a check pays for a tab, not a start.
//   - A few checks run at once on the whole machine (GPU_CHECK_SLOTS, 3), whichever session or repository they
//     come from. The others wait in line, first come first served, before their own timeouts start.
//   - Pages draw at most 30 frames a second. Chrome's own limit is off, because it stops frames while the
//     display sleeps; without another limit one page takes a whole core or more.
//
// Each page has its own storage (a browser context), which goes when the check ends or dies. The line, the
// limit and Chrome belong to a keeper process (browser-keeper.mjs) that the first check starts.

import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Raise this when client and keeper stop understanding each other: each number has a keeper of its own.
const PROTOCOL = 1;

/** Where the keeper lives. GPU_CHECK_DIR gives a test a keeper of its own. */
export function keeperDir() {
  if (process.env.GPU_CHECK_DIR) return process.env.GPU_CHECK_DIR;
  const base = process.platform === "darwin" ? join(homedir(), "Library", "Caches") : (process.env.XDG_RUNTIME_DIR ?? tmpdir());
  return join(base, `gpu-checks-${PROTOCOL}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tryConnect(path) {
  return new Promise((res) => {
    const socket = connect(path);
    socket.once("connect", () => res(socket));
    socket.once("error", () => res(null));
  });
}

async function connectToKeeper() {
  const dir = keeperDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "keeper.sock");
  const until = Date.now() + 20000;
  let startAgainAt = 0;
  for (;;) {
    const socket = await tryConnect(path);
    if (socket) return socket;
    if (Date.now() > until) {
      let log = "";
      try { log = readFileSync(join(dir, "keeper.log"), "utf8").slice(-1500); } catch {}
      throw new Error(`The browser keeper did not start (${dir}).\n${log}`);
    }
    // (Several checks may each start one; the first to take the lock stays and the others leave.)
    if (Date.now() >= startAgainAt) {
      startAgainAt = Date.now() + 4000;
      const log = openSync(join(dir, "keeper.log"), "a");
      spawn(process.execPath, [fileURLToPath(new URL("./browser-keeper.mjs", import.meta.url)), dir], {
        detached: true,
        stdio: ["ignore", log, log],
        cwd: dir,
      }).unref();
      closeSync(log);
    }
    await sleep(60);
  }
}

/** Waits in line, then holds a place until `release`. The place is also given back if this process dies. */
async function takePlace(request, onLost) {
  // (A keeper that leaves for want of work may drop a check that came at that moment. The next one takes it.)
  for (let tries = 1; ; tries++) {
    try {
      return await askForPlace(request, onLost);
    } catch (err) {
      if (!err.dropped || tries >= 4) throw err;
      await sleep(250 * tries);
    }
  }
}

async function askForPlace(request, onLost) {
  const socket = await connectToKeeper();
  socket.setEncoding("utf8");
  let held = false;
  let released = false;
  let said = 0;
  const grant = await new Promise((res, rej) => {
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk;
      for (let at; (at = buffer.indexOf("\n")) >= 0; buffer = buffer.slice(at + 1)) {
        const msg = JSON.parse(buffer.slice(0, at));
        if (msg.type === "go") {
          held = true;
          res(msg);
        } else if (msg.type === "wait" && Date.now() - said > 30000) {
          said = Date.now();
          process.stderr.write(`[browser] waiting for a place: ${msg.ahead} ahead, running now: ${msg.running.join(", ") || "none"}\n`);
        } else if (msg.type === "error") {
          rej(new Error(msg.message));
        } else if (msg.type === "expired") {
          onLost(new Error(msg.message));
        }
      }
    });
    const gone = () => {
      if (released) return;
      const err = Object.assign(new Error("The browser keeper went away"), { dropped: true });
      if (held) onLost(err);
      else rej(err);
    };
    socket.on("error", gone);
    socket.on("close", gone);
    socket.write(JSON.stringify(request) + "\n");
  }).catch((err) => {
    released = true;
    socket.destroy();
    throw err;
  });
  return {
    ...grant,
    release() {
      released = true;
      socket.destroy();
    },
  };
}

// Runs in the page before its own scripts. All callbacks of one frame run together with one time, as the browser's do.
function limitFrames(fps) {
  const native = globalThis.requestAnimationFrame?.bind(globalThis);
  if (!native) return;
  const gap = 1000 / fps;
  let waiting = new Map();
  let running = null;
  let asked = false;
  let ids = 0;
  let due = 0;
  const flush = (now) => {
    asked = false;
    due = Math.max(due + gap, performance.now() + gap / 4);
    running = waiting;
    waiting = new Map();
    for (const [id, callback] of running) {
      running.delete(id);
      try { callback(now); } catch (err) { globalThis.reportError(err); }
    }
    running = null;
  };
  globalThis.requestAnimationFrame = (callback) => {
    if (typeof callback !== "function") throw new TypeError("requestAnimationFrame needs a function");
    waiting.set(++ids, callback);
    if (!asked) {
      asked = true;
      const wait = due - performance.now();
      if (wait > 1) setTimeout(() => native(flush), wait);
      else native(flush);
    }
    return ids;
  };
  globalThis.cancelAnimationFrame = (id) => {
    waiting.delete(id);
    running?.delete(id);
  };
}

/**
 * A clean tab, once there is a place for it.
 *
 * - `name`: what the others in line are told is running.
 * - `width`, `height`, `scale`: the page's size in CSS pixels and its pixel ratio.
 * - `fps`: the most frames a second the page draws (30); 0 for no limit.
 * - `alone`: run with no other check beside it. For anything that measures time.
 * - `vsync`: Chrome's own frame timing, and `fps` is left out. Its frames stop while the display sleeps.
 * - `headed`: a visible window. Only when a person asks to see it.
 * - `args`: further Chrome switches. Checks with the same switches share a Chrome.
 * - `minutes`: after this long the place is taken back (15), so a hung check does not hold up the rest.
 */
export async function openPage({
  name = process.argv[1]?.split("/").pop() ?? "check",
  width = 1280,
  height = 800,
  scale = 1,
  fps = 30,
  alone = false,
  vsync = false,
  headed = false,
  args = [],
  minutes = 15,
} = {}) {
  let ws;
  let lost = null;
  const pending = new Map();
  const fail = (err) => {
    lost ??= err;
    for (const p of pending.values()) p.reject(lost);
    pending.clear();
    ws?.close();
  };
  const place = await takePlace({ name, alone, vsync, headed, args, minutes }, fail);

  const listeners = new Map();
  const errors = [];
  let contextId;
  try {
    ws = new WebSocket(place.wsUrl);
    await new Promise((res, rej) => {
      ws.addEventListener("open", res, { once: true });
      ws.addEventListener("error", () => rej(new Error("Cannot reach the shared Chrome")), { once: true });
    });
    ws.addEventListener("close", () => fail(new Error("The shared Chrome closed the connection")));

    let ids = 0;
    const command = (method, params, sessionId) =>
      new Promise((res, rej) => {
        if (lost) return rej(lost);
        const id = ++ids;
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    const emit = (method, params, sessionId) => {
      for (const fn of listeners.get(method) ?? []) fn(params, sessionId);
    };
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (!msg.id) return emit(msg.method, msg.params, msg.sessionId);
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else p.resolve(msg.result);
    });

    ({ browserContextId: contextId } = await command("Target.createBrowserContext", { disposeOnDetach: true }));
    const { targetId } = await command("Target.createTarget", { url: "about:blank", browserContextId: contextId, newWindow: true, width, height });
    const { sessionId } = await command("Target.attachToTarget", { targetId, flatten: true });

    /** Sends a DevTools command to the page, or to another session if one is named. */
    const send = (method, params = {}, to = sessionId) => {
      if (method === "Browser.close" || method === "Browser.crash") throw new Error(`${method}: this Chrome is shared; use close()`);
      return command(method, params, to);
    };
    const on = (method, fn) => {
      if (!listeners.has(method)) listeners.set(method, new Set());
      listeners.get(method).add(fn);
      return () => listeners.get(method).delete(fn);
    };

    on("Runtime.exceptionThrown", (p, from) => {
      if (from !== sessionId) return;
      errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? "Runtime exception");
    });
    on("Runtime.consoleAPICalled", (p, from) => {
      if (from !== sessionId || p.type !== "error") return;
      errors.push(`console.error: ${(p.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ")}`);
    });
    on("Log.entryAdded", (p, from) => {
      if (from === sessionId && p.entry?.level === "error") errors.push(`log.error: ${p.entry.text}`);
    });
    on("Inspector.targetCrashed", (_p, from) => {
      if (from === sessionId) fail(new Error("The page crashed"));
    });

    await Promise.all([
      send("Page.enable"),
      send("Runtime.enable"),
      send("Log.enable"),
      send("Inspector.enable"),
      send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false }),
      // (Every tab is the one in front, however many there are: none is throttled or told it is hidden.)
      send("Emulation.setFocusEmulationEnabled", { enabled: true }),
      ...(fps > 0 && !vsync ? [send("Page.addScriptToEvaluateOnNewDocument", { source: `(${limitFrames})(${Number(fps)})`, runImmediately: true })] : []),
    ]);

    /** Runs the body of an async function in the page and returns what it returns. */
    const evalJs = async (body, timeoutMs = 45000) => {
      let timer;
      const res = await Promise.race([
        send("Runtime.evaluate", { expression: `(async () => {\n${body}\n})()`, awaitPromise: true, returnByValue: true }),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`eval timed out after ${timeoutMs} ms`)), timeoutMs); }),
      ]).finally(() => clearTimeout(timer));
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "Evaluation failed");
      return res.result?.value;
    };

    /** Opens an address and waits for its load event. The errors of the page before it are dropped. */
    const navigate = async (url) => {
      errors.length = 0;
      let off;
      const loaded = new Promise((res) => { off = on("Page.loadEventFired", (_p, from) => { if (from === sessionId) res(); }); });
      try {
        const { errorText } = await send("Page.navigate", { url });
        if (errorText) throw new Error(`Cannot open ${url}: ${errorText}`);
        await loaded;
      } finally {
        off();
      }
    };

    let closed = false;
    return {
      sessionId,
      targetId,
      /** Which Chrome this is, as `Browser.getVersion` gives it. */
      browserVersion: place.version,
      /** Exceptions, `console.error` and logged errors of the page that is open. */
      errors,
      send,
      on,
      evalJs,
      navigate,
      async close() {
        if (closed) return;
        closed = true;
        // (The tab goes before the place does, so the next check does not share the card with it.)
        if (!lost) await Promise.race([command("Target.disposeBrowserContext", { browserContextId: contextId }).catch(() => {}), sleep(3000)]);
        lost ??= new Error("The page is closed");
        ws.close();
        place.release();
      },
    };
  } catch (err) {
    ws?.close();
    place.release();
    throw err;
  }
}
