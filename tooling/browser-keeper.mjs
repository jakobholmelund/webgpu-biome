// Keeps the Chrome that all checks on this machine share, and the line in front of it. Started by browser.mjs.
//
// A check connects to keeper.sock, asks for a place and holds it for as long as the connection is open. The
// system closes the connection when a check dies, however it dies, so no place is ever left taken.
//
//   GPU_CHECK_SLOTS      how many checks run at once (3)
//   GPU_CHECK_IDLE_S     how long Chrome and this process stay with nothing to do (300)
//   CHROME_PATH          another Chrome
// (They are read when the keeper starts, so a change takes hold once the one that runs has gone idle.)

import { execFile, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("browser-keeper.mjs is started by browser.mjs");
const SLOTS = Math.max(1, Math.floor(Number(process.env.GPU_CHECK_SLOTS) || 3));
const IDLE_MS = (Number(process.env.GPU_CHECK_IDLE_S) || 300) * 1000;
// A Chrome is replaced after this many checks, before whatever they left in its GPU process matters.
const CHECKS_PER_CHROME = 60;

const log = (text) => process.stdout.write(`${new Date().toISOString()} [${process.pid}] ${text}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- One keeper per folder. A port is the lock, since the system frees it with the process. ---
const lock = createServer((socket) => socket.destroy());
const lockPort = 20000 + (createHash("sha256").update(dir).digest().readUInt16BE(0) % 12000);
await new Promise((res) => {
  lock.once("error", (err) => {
    log(`leaves: port ${lockPort} is taken (${err.code}), by another keeper most likely`);
    process.exit(0);
  });
  lock.listen(lockPort, "127.0.0.1", res);
});
if (statSync(join(dir, "keeper.log"), { throwIfNoEntry: false })?.size > 1_000_000) truncateSync(join(dir, "keeper.log"));
// (With the lock held nothing else uses this folder: what is in it was left by a keeper that was killed.)
rmSync(join(dir, "keeper.sock"), { force: true });
for (const name of readdirSync(dir).filter((n) => n.startsWith("profile-"))) {
  const profile = join(dir, name);
  let pid = 0;
  try { pid = Number(readFileSync(join(profile, "keeper-chrome.pid"), "utf8")); } catch {}
  // (Its Chrome may still run. The number alone does not prove it: the system gives numbers out again.)
  if (pid > 1 && spawnSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout?.includes(profile)) {
    log(`ends chrome ${pid}, left by a keeper that was killed`);
    process.kill(pid, "SIGKILL");
    await sleep(300);
  }
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

// --- Chrome ---
const chromePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => p && existsSync(p));

/** @type {Map<string, Promise<any>>} the Chrome new checks go to, for each set of switches */
const current = new Map();
const chromes = new Set();

const switches = ({ vsync, headed, args }) => [
  ...(headed ? ["--new-window"] : ["--headless=new"]),
  // No check makes a sound: a person works beside them.
  "--mute-audio",
  "--enable-unsafe-webgpu",
  // Frames go on while the display sleeps. browser.mjs limits them in the page instead.
  ...(vsync ? [] : ["--disable-gpu-vsync", "--disable-frame-rate-limit"]),
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--no-first-run",
  "--no-default-browser-check",
  ...args,
];

async function startChrome(key, list) {
  if (!chromePath) throw new Error("No Chrome or Chromium on this machine (CHROME_PATH names another)");
  const profile = mkdtempSync(join(dir, "profile-"));
  const proc = spawn(chromePath, [...list, "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  if (proc.pid) writeFileSync(join(profile, "keeper-chrome.pid"), String(proc.pid));
  const chrome = { key, proc, users: 0, served: 0, retired: false, wsUrl: "", version: null, ws: null, gpuPid: 0, ask: null };
  chromes.add(chrome);
  proc.once("exit", (code, signal) => {
    log(`chrome ${proc.pid} ended (${code ?? signal}) after ${chrome.served} checks`);
    retire(chrome);
    chromes.delete(chrome);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    restIfIdle();
  });
  try {
    chrome.wsUrl = await new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error("Chrome did not open its DevTools socket within 45 s")), 45000);
      let text = "";
      proc.stderr.on("data", (chunk) => {
        if (chrome.wsUrl) return;
        text += chunk;
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(text);
        if (m) {
          clearTimeout(timer);
          chrome.wsUrl = m[1];
          res(m[1]);
        }
      });
      proc.once("error", (err) => { clearTimeout(timer); rej(err); });
      proc.once("exit", (code) => { clearTimeout(timer); rej(new Error(`Chrome ended while starting (${code}): ${text.slice(-600)}`)); });
    });
    chrome.ws = new WebSocket(chrome.wsUrl);
    await new Promise((res, rej) => {
      chrome.ws.addEventListener("open", res, { once: true });
      chrome.ws.addEventListener("error", () => rej(new Error("Cannot reach Chrome's DevTools socket")), { once: true });
    });
    let ids = 0;
    const waiting = new Map();
    chrome.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      waiting.get(msg.id)?.(msg.result ?? null);
      waiting.delete(msg.id);
    });
    chrome.ask = (method) =>
      Promise.race([
        new Promise((res) => {
          waiting.set(++ids, res);
          try { chrome.ws.send(JSON.stringify({ id: ids, method })); } catch { res(null); }
        }),
        sleep(10000).then(() => null),
      ]);
    chrome.version = await chrome.ask("Browser.getVersion");
    if (!chrome.version) throw new Error("Chrome does not answer");
  } catch (err) {
    retire(chrome);
    proc.kill("SIGKILL");
    throw err;
  }
  log(`chrome ${proc.pid} started: ${chrome.version.product} ${key}`);
  return chrome;
}

/**
 * Whether a check may still be given this Chrome: it answers, and its GPU process is the one it had. After that
 * process has crashed a page may find no WebGPU at all. (The system is asked, since Chrome's own
 * `SystemInfo.getProcessInfo` goes on giving the number of the process that crashed.)
 */
async function sound(chrome) {
  if (chrome.retired || !(await chrome.ask("Browser.getVersion"))) return false;
  const gpu = await new Promise((res) => {
    execFile("pgrep", ["-P", String(chrome.proc.pid), "-f", "type=gpu-process"], (_err, out) => res(Number(out.trim().split("\n")[0]) || 0));
  });
  if (chrome.gpuPid && gpu !== chrome.gpuPid) return false;
  chrome.gpuPid = gpu;
  return true;
}

function retire(chrome) {
  if (!chrome.retired) {
    chrome.retired = true;
    if (current.get(chrome.key)?.chrome === chrome) current.delete(chrome.key);
  }
  if (chrome.users === 0) endChrome(chrome);
}

function endChrome(chrome) {
  if (chrome.proc.exitCode !== null || chrome.proc.signalCode !== null) return;
  chrome.proc.kill("SIGTERM");
  setTimeout(() => {
    if (chrome.proc.exitCode === null && chrome.proc.signalCode === null) chrome.proc.kill("SIGKILL");
  }, 4000).unref();
}

async function chromeFor(request) {
  const list = switches(request);
  const key = list.join(" ");
  for (let tries = 0; tries < 3; tries++) {
    let entry = current.get(key);
    if (!entry) {
      entry = { chrome: null, ready: null };
      current.set(key, entry);
      entry.ready = startChrome(key, list).then((c) => (entry.chrome = c));
      entry.ready.catch(() => { if (current.get(key) === entry) current.delete(key); });
    }
    const chrome = await entry.ready;
    // (Taken before asking, so it is not closed in between.)
    chrome.users++;
    if (await sound(chrome)) {
      if (++chrome.served >= CHECKS_PER_CHROME) retire(chrome);
      return chrome;
    }
    log(`chrome ${chrome.proc.pid} is no longer sound; the next check gets a new one`);
    chrome.users--;
    retire(chrome);
  }
  throw new Error("No Chrome stayed up long enough to use");
}

// --- The line ---
let line = [];
const running = new Set();

// How long a check of each name took the last time, in ms.
const timesPath = join(dir, "times.json");
let times = {};
try { times = JSON.parse(readFileSync(timesPath, "utf8")); } catch {}

const tell = (check, msg) => { if (!check.gone) check.socket.write(JSON.stringify(msg) + "\n"); };

function next() {
  // A check that runs alone waits for the rest to finish, and those behind it wait for it: except one that will be done,
  // as long as it took last time, before the rest is. It costs the lone check nothing, and the places are free anyway.
  let restDone = Infinity;
  for (let i = 0; i < line.length && ![...running].some((c) => c.alone); ) {
    const check = line[i];
    const inTime = restDone === Infinity || Date.now() + (times[check.name] ?? Infinity) <= restDone;
    if (inTime && (check.alone ? running.size === 0 : running.size < SLOTS)) {
      line.splice(i, 1);
      running.add(check);
      void begin(check);
      continue;
    }
    if (check.alone && restDone === Infinity) restDone = Math.max(...[...running].map((c) => (c.began ?? Date.now()) + (times[c.name] ?? 0)));
    else if (restDone === Infinity) break;
    i++;
  }
  line.forEach((check, i) => tell(check, { type: "wait", ahead: i, running: [...running].map((c) => c.name) }));
}

async function begin(check) {
  try {
    const chrome = await chromeFor(check);
    if (check.gone) {
      leaveChrome(chrome);
      return;
    }
    check.chrome = chrome;
    check.began = Date.now();
    check.timer = setTimeout(() => {
      log(`${check.name}: its ${check.minutes} minutes are over`);
      tell(check, { type: "expired", message: `This check held its place for ${check.minutes} minutes and lost it (openPage's \`minutes\`)` });
      check.socket.end();
      end(check);
    }, check.minutes * 60000);
    log(`${check.name} runs in chrome ${chrome.proc.pid} (${running.size} of ${SLOTS}, ${line.length} in line)`);
    tell(check, { type: "go", wsUrl: chrome.wsUrl, version: chrome.version });
  } catch (err) {
    log(`${check.name}: ${err.message}`);
    tell(check, { type: "error", message: err.message });
    check.socket.end();
    end(check);
  }
}

function leaveChrome(chrome) {
  chrome.users--;
  if (chrome.retired && chrome.users === 0) endChrome(chrome);
}

function end(check) {
  if (check.gone) return;
  check.gone = true;
  clearTimeout(check.timer);
  line = line.filter((c) => c !== check);
  running.delete(check);
  if (check.began) {
    times[check.name] = Date.now() - check.began;
    try { writeFileSync(timesPath, JSON.stringify(times)); } catch {}
  }
  if (check.chrome) leaveChrome(check.chrome);
  next();
  restIfIdle();
}

const server = createServer((socket) => {
  socket.setEncoding("utf8");
  let check = null;
  let buffer = "";
  socket.on("data", (chunk) => {
    if (check) return;
    buffer += chunk;
    const at = buffer.indexOf("\n");
    if (at < 0) return;
    const r = JSON.parse(buffer.slice(0, at));
    check = {
      socket, chrome: null, timer: null, began: null, gone: false,
      name: String(r.name).slice(0, 80), alone: r.alone === true, vsync: r.vsync === true, headed: r.headed === true,
      args: Array.isArray(r.args) ? r.args.map(String) : [], minutes: Number(r.minutes) > 0 ? Number(r.minutes) : 15,
    };
    clearTimeout(idle);
    line.push(check);
    next();
  });
  socket.on("error", () => {});
  socket.on("close", () => { if (check) end(check); });
});

// --- The end ---
let idle;
function restIfIdle() {
  clearTimeout(idle);
  if (running.size === 0 && line.length === 0) idle = setTimeout(() => void leave("nothing to do"), IDLE_MS);
}

let leaving = false;
async function leave(why) {
  if (leaving) return;
  leaving = true;
  log(`leaves: ${why}`);
  server.close();
  for (const chrome of chromes) endChrome(chrome);
  for (let i = 0; i < 60 && chromes.size > 0; i++) await sleep(100);
  for (const chrome of chromes) chrome.proc.kill("SIGKILL");
  process.exit(0);
}
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => void leave(signal));

server.listen(join(dir, "keeper.sock"), () => log(`keeps ${SLOTS} places`));
restIfIdle();
