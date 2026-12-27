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
// A check with several pages at once (two players, a phone and a big screen) takes one place for all of them with
// `openBrowser`, which speaks the DevTools protocol itself.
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
 * One place in line, and with it the shared Chrome as far as this check may use it: any number of pages, each made
 * with the DevTools protocol's own commands. `openPage` below is simpler, for a check with one page.
 *
 *   const { cdp, listen, close } = await openBrowser({ name: "rooms" });
 *   const { browserContextId } = await cdp("Target.createBrowserContext"); // storage of its own
 *   const { targetId } = await cdp("Target.createTarget", { url: "about:blank", browserContextId });
 *   const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });
 *   await cdp("Page.navigate", { url }, sessionId);
 *
 * A page attached to draws at most `fps` frames a second and never counts as one behind the others; one made with no
 * context named gets one of this check's own. `listen(fn)` hands over every event as it comes. All of it goes when
 * the check closes, ends or dies.
 *
 * - `hideScrollbars`: what `--hide-scrollbars` did, for these pages alone.
 * - The rest is as for `openPage`.
 */
export async function openBrowser({
  name = process.argv[1]?.split("/").pop() ?? "check",
  fps = 30,
  alone = false,
  vsync = false,
  headed = false,
  hideScrollbars = false,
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
  const listeners = new Set();
  const contexts = new Set();
  let ids = 0;
  const command = (method, params = {}, sessionId) =>
    new Promise((res, rej) => {
      if (lost) return rej(lost);
      const id = ++ids;
      pending.set(id, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const newContext = async (params = {}) => {
    const made = await command("Target.createBrowserContext", { ...params, disposeOnDetach: true });
    contexts.add(made.browserContextId);
    return made;
  };
  let ownContext = null;

  try {
    ws = new WebSocket(place.wsUrl);
    await new Promise((res, rej) => {
      ws.addEventListener("open", res, { once: true });
      ws.addEventListener("error", () => rej(new Error("Cannot reach the shared Chrome")), { once: true });
    });
  } catch (err) {
    ws?.close();
    place.release();
    throw err;
  }
  ws.addEventListener("close", () => fail(new Error("The shared Chrome closed the connection")));
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (!msg.id) {
      for (const fn of listeners) fn(msg);
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
    else p.resolve(msg.result);
  });

  /** Sends a DevTools command: to the browser, or to the page whose `sessionId` is given. */
  const cdp = async (method, params = {}, sessionId) => {
    if (method === "Browser.close" || method === "Browser.crash") throw new Error(`${method}: this Chrome is shared; use close()`);
    if (method === "Target.createBrowserContext") return newContext(params);
    if (method === "Target.createTarget") {
      const browserContextId = params.browserContextId ?? (await (ownContext ??= newContext())).browserContextId;
      return command(method, { ...params, browserContextId, newWindow: true });
    }
    const result = await command(method, params, sessionId);
    if (method === "Target.attachToTarget") {
      await Promise.all([
        command("Page.enable", {}, result.sessionId),
        // (Every tab is the one in front, however many there are: none is throttled or told it is hidden.)
        command("Emulation.setFocusEmulationEnabled", { enabled: true }, result.sessionId),
        ...(hideScrollbars ? [command("Emulation.setScrollbarsHidden", { hidden: true }, result.sessionId)] : []),
        ...(fps > 0 && !vsync ? [command("Page.addScriptToEvaluateOnNewDocument", { source: `(${limitFrames})(${Number(fps)})`, runImmediately: true }, result.sessionId)] : []),
      ]);
    }
    return result;
  };

  let closed = false;
  return {
    cdp,
    /** Calls `fn` with every event (`{ method, params, sessionId }`), until the function it returns is called. */
    listen(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Which Chrome this is, as `Browser.getVersion` gives it. */
    version: place.version,
    /** Gives the browser up: every command waiting or still to come fails with `err`. */
    fail,
    async close() {
      if (closed) return;
      closed = true;
      // (The tabs go before the place does, so the next check does not share the card with them.)
      if (!lost) await Promise.race([Promise.all([...contexts].map((browserContextId) => command("Target.disposeBrowserContext", { browserContextId }).catch(() => {}))), sleep(3000)]);
      lost ??= new Error("The page is closed");
      ws.close();
      place.release();
    },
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
  const browser = await openBrowser({ name, fps, alone, vsync, headed, args, minutes });
  const { cdp } = browser;
  const listeners = new Map();
  const errors = [];
  try {
    browser.listen(({ method, params, sessionId: from }) => {
      for (const fn of listeners.get(method) ?? []) fn(params, from);
    });
    const { targetId } = await cdp("Target.createTarget", { url: "about:blank", width, height });
    const { sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true });

    /** Sends a DevTools command to the page, or to another session if one is named. */
    const send = (method, params = {}, to = sessionId) => cdp(method, params, to);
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
      if (from === sessionId) browser.fail(new Error("The page crashed"));
    });

    await Promise.all([
      send("Runtime.enable"),
      send("Log.enable"),
      send("Inspector.enable"),
      send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false }),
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

    return {
      sessionId,
      targetId,
      /** Which Chrome this is, as `Browser.getVersion` gives it. */
      browserVersion: browser.version,
      /** Exceptions, `console.error` and logged errors of the page that is open. */
      errors,
      send,
      on,
      evalJs,
      navigate,
      close: () => browser.close(),
    };
  } catch (err) {
    await browser.close();
    throw err;
  }
}
