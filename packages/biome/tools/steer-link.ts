// The way from a person's own AI app to the page they have open (lab/steer/README.md).
//
//   Claude Code, Codex, Cursor …  --MCP over HTTP-->  /mcp  (this file)  --events-->  the tab (lab/steer/link.ts)
//
// It runs inside whatever serves the pages on this machine, Vite's dev or preview server, and is never in a build. It
// holds no place and decides nothing: a call is handed to the tab, whose desk (lab/steer/desk.ts) does the work, and
// the tab's answer is handed back. Only `open` is its own: it writes an address, and the tab goes there.
//
// Who may speak to it: this machine alone. A web page in the person's browser could try to as well, so a request that
// comes from another site, or was sent to another name than this machine's own, is refused; and the tab's side takes
// requests from these pages alone. Nothing reaches a page until the person has pressed "Connect your AI" there, and it
// ends when they press "Stop" or close the tab.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import type { Picture, Said } from "../lab/steer/desk.ts";
import { type Words, readEdit } from "../lab/steer/words.ts";

/** Newest first: an app that asks for one that is not here is given the first. */
export const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/** What /steer/here says, by which a page knows that it is this that answers. */
export const HERE = "biome-steer";
/** The longest a call waits for the tab: Codex gives up at 60 seconds. */
const WAIT_MS = 47_000;
/** The largest thing an app may send, and a tab (it sends pictures); how much text goes back; how many calls may wait for one tab. */
const MOST_IN = 256 * 1024, MOST_FROM_TAB = 8 * 1024 * 1024, MOST_TEXT = 60_000, MOST_WAITING = 8;

// ---- What an app is told ----

const INSTRUCTIONS = `Biome Graphics draws realistic landscapes and plants in the person's own browser. With these tools you work on the page they have open, while they watch. There are two pages.

"place": a mountain valley made from a number, to walk in. You can plant and take away trees, open clearings, sow flowers, lay a path, raise a hill, put down stones, and set the hour, the season and the sky.
"studio": one tree, plant or rock on a table. You can choose which, grow it in another shape, prune it, and set its age, size and day of the year. A tree made there can be kept under a name and then planted in a place.

Begin with \`look\`: its first answer brings the guide with every edit there is, what is there now, and a picture. If no page is connected, use \`open\`. Then use \`change\` with a list of edits. Read what came of each, look again, and put right what is not as it was meant before you say it is done.

One \`change\` is one step that the person can take back, so put what belongs together in one. Make the change that was asked for and no other. Tell them in plain words what you did, without the names of edits.`;

/** What a new page may be asked for. Read like an edit (words.ts), so that what is not understood comes back as a sentence. */
export const OPENS = {
  place: { says: "A mountain valley to walk in.", args: {
    seed: { is: "number", least: 0, most: 999999, whole: true, may: true, says: "The place's number: the same number is the same valley. Left out: a new one." },
    layout: { is: "word", of: ["across", "shore", "high", "tarn", "stream", "edge"], may: true, says: "What the opening looks at. across: over a lake. shore: along its shore. high: down on it from a rise. tarn: a small lake in the wood. stream: a slow stream through a meadow. edge: a meadow from the edge of the wood, without water." },
    wood: { is: "number", least: 0, most: 1, may: true, says: "How much of the land the wood takes." },
    flowers: { is: "number", least: 0, most: 1, may: true, says: "How much of the meadow stands in flower." },
    woods: { is: "word", of: ["mountain", "beech", "larch", "heath", "wet"], may: true, says: "What grows there. mountain: spruce, pine and birch. beech: a beech wood. larch: a high valley of larches. heath: pines and birches over heather. wet: alders and willows. Left out: the number decides. Say it where it matters which trees or flowers there are." },
    season: { is: "word", of: ["may", "june", "august", "september", "october"], may: true, says: "june with its flowers, august with the heather out, september with its birches turning, october with beeches and larches in gold." },
    light: { is: "word", of: ["clear", "low"], may: true, says: "clear: the sun well up. low: an hour from its rise or its setting." },
    mountains: { is: "word", of: ["one", "twins", "wall", "three"], may: true, says: "What stands behind: one great summit, two, a long wall, or three." },
    leader: { is: "word", of: ["lupins", "daisies", "cornflowers", "poppies"], may: true, says: "Which flowers lead in the meadow of a \"mountain\" wood. (The others have their own: once there, the guide names them.)" },
  } },
  studio: { says: "One tree, plant or rock on a table.", args: {
    kind: { is: "word", of: ["tree", "plant", "rock"], may: true, says: "Which shelf." },
  } },
} as const satisfies Words;

type Things = Readonly<Record<string, readonly { id: string; name: string; latin?: string }[]>>;
const plainly = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");
/** One of the studio's things by the name somebody has for it. */
export function thingCalled(things: Things, name: string, kind?: string): { kind: string; id: string; name: string } | { why: string } {
  const shelves = Object.keys(things).filter((k) => !kind || k === kind), all = shelves.flatMap((k) => things[k].map((t) => ({ kind: k, id: t.id, name: t.name, words: [t.name, t.id, t.latin ?? ""].map(plainly) }))), asked = plainly(name);
  const found = all.filter((t) => asked && t.words.includes(asked)), near = found.length || asked.length < 3 ? found : all.filter((t) => t.words.some((w) => w.includes(asked)));
  if (near.length === 1 || found.length) { const [{ words: _, ...thing }] = near; return thing; }
  if (near.length) return { why: `there are several called so: ${near.map((t) => t.name).join(", ")}. Which one?` };
  return { why: `the studio has no "${name.slice(0, 40)}"${kind ? ` among its ${kind}s` : ""}. It has ${shelves.map((k) => `the ${k}s ${things[k].map((t) => t.name).join(", ")}`).join("; ")}` };
}

/** The address an `open` asks for, beside the pages, and what it is in words. */
export function addressOf(args: Record<string, unknown>, things: Things, deal: () => number): { to: string; says: string } | { why: string } {
  const { page, name, ...rest } = args, given = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  if (page === "back") return name || Object.keys(given).length ? { why: `"back" takes nothing else: that page comes as it was left` } : { to: "back", says: "back at the page they had before, as it was left" };
  if (page !== "place" && page !== "studio") return { why: `"page" is "place", "studio" or "back"` };
  if (page === "place" && name) return { why: `a place has a number ("seed"), not a name; "name" is for the studio` };
  const read = readEdit(OPENS, { do: page, ...given });
  if ("why" in read) return { why: String(read.why) };
  const { do: _, ...asked } = read;
  if (page === "place") {
    // (The leaders are named for the mountains' own meadow: who asks for one asks for that.)
    const { seed = deal(), ...said } = asked, more = said.leader && !said.woods ? { ...said, woods: "mountain" } : said, words = new URLSearchParams({ seed: String(seed), ...Object.fromEntries(Object.entries(more).map(([k, v]) => [k, String(v)])) });
    return { to: `grove.html?${words}`, says: `at place number ${seed}${Object.keys(more).length ? ` (${Object.entries(more).map(([k, v]) => `${k}: ${v}`).join(", ")})` : ""}` };
  }
  if (!asked.kind && !name) return { to: "studio.html", says: "in the studio" };
  const thing = name ? thingCalled(things, String(name), asked.kind as string | undefined) : { kind: String(asked.kind), ...things[String(asked.kind)][0] };
  return "why" in thing ? { why: String(thing.why) } : { to: `studio.html#${thing.kind}/${encodeURIComponent(thing.id)}`, says: `in the studio, at the ${thing.kind} "${thing.name}"` };
}

const propertyOf = (words: Words) => Object.fromEntries(Object.entries(words).flatMap(([page, { args }]) => Object.entries(args).map(([key, a]) => [key, {
  ...(a.is === "number" ? { type: a.whole ? "integer" : "number", minimum: a.least, maximum: a.most } : { type: "string", ...(a.is === "word" ? { enum: a.of } : {}) }), description: `For a ${page === "place" ? "place" : "thing in the studio"}. ${a.says}`,
}])));
const PICTURE = { type: "boolean", description: "false: words only, which is quicker. Usually true." };
const TOOLS = [
  {
    name: "open",
    title: "Open a place or the studio",
    description: `Opens a page in the person's browser: a mountain valley to walk in ("place"), or the studio with one tree, plant or rock ("studio"). If a tab of theirs is connected, that tab goes there and you get what \`look\` says of it. If none is, you get a link for them to open. It leaves the page they have open. "back" opens the page they had before that one, just as it was left: go to the studio to make a tree, and "back" to the place to plant it. To change what is open already, use \`change\`. Examples: {"page":"place","layout":"tarn","light":"low"}, {"page":"studio","kind":"tree","name":"Silver birch"}, {"page":"back"}.`,
    inputSchema: { type: "object", properties: { page: { type: "string", enum: ["place", "studio", "back"], description: "Which page. back: the one they had before, as it was left." }, ...propertyOf(OPENS), name: { type: "string", description: "For a thing in the studio. Its name: Oak, Silver birch, Scots pine, Foxglove, Rugged boulder. A name it does not have brings the list." } }, required: ["page"], additionalProperties: false },
    annotations: { title: "Open a place or the studio", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "look",
    title: "Look at the page",
    description: "What is on the page the person has open, in words and as a picture. Call it first: its first answer also brings the guide, with every edit that `change` takes there. Call it again after a change to check it, and when they say \"here\" or \"this\". It changes nothing.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        from: { anyOf: [{ type: "string", description: "here: as the person sees it now. start: as the page opens. map: a place from above, with names, the best to place things by. In the studio also a side: front, left, back, right, above." }, { type: "object", additionalProperties: { type: "number" }, description: "A spot of your own. In a place for example {\"ahead\": 20, \"right\": -5, \"toward\": 90}, in the studio {\"round\": 90, \"high\": 20}." }], description: "Where the picture is taken from: \"here\" (usual), \"start\", \"map\", or a spot as an object of numbers. The person's own view does not move." },
        near: { type: "number", minimum: 0, maximum: 120, description: "In a place: names what stands within so many metres, usually 25." },
        picture: PICTURE, guide: { type: "boolean", description: "true: the guide with all edits once more." },
      },
    },
    annotations: { title: "Look at the page", readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "change",
    title: "Change the page",
    description: `Changes what is on the page, as one step that the person can take back. The answer says what came of each edit and shows a picture. \`edits\` is a list of objects, each with "do" (the edit's name) and what that edit takes. Which there are depends on the page: the guide in the first answer of \`look\` has them all, so look first. If one edit is not understood, none is made, and the answer says why. For a place, for example: [{"do":"clearing","ahead":14,"right":-6,"across":12},{"do":"trees","kind":"birch","ahead":22,"right":-9,"count":5},{"do":"light","hour":20}], where ahead and right are metres from where one stands as the place opens. For a tree in the studio: [{"do":"age","to":1.3},{"do":"shape","across":16},{"do":"clear","to":3}].`,
    inputSchema: {
      type: "object", additionalProperties: false, required: ["why", "edits"],
      properties: {
        why: { type: "string", description: "What this changes, in a few plain words that the person reads as it happens: \"A clearing with five birches by the water\"." },
        edits: { type: "array", minItems: 1, maxItems: 40, description: "The edits, made in this order. The first answer of `look` brings the guide to all of them.", items: { type: "object", properties: { do: { type: "string", description: "The edit's name, from the guide." } }, required: ["do"], additionalProperties: true } },
        picture: PICTURE,
      },
    },
    annotations: { title: "Change the page", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "undo",
    title: "Take the last change back",
    description: "Takes back your last change, all of its edits, and shows a picture. Not where the person has changed something since: that is theirs. A place that was left for the studio still has its steps when you come back to it with `open`.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "Take the last change back", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
];

const deeper = (v: unknown, most: number): boolean => !!v && typeof v === "object" && (most <= 0 || Object.values(v).some((o) => deeper(o, most - 1)));
/** What an app sent, as the desk takes it. (Some apps send a list or an object as text.) */
export function argsOf(tool: string, sent: unknown): Record<string, unknown> {
  const given = sent && typeof sent === "object" && !Array.isArray(sent) ? { ...(sent as Record<string, unknown>) } : {};
  const { properties } = TOOLS.find((t) => t.name === tool)!.inputSchema;
  // (What `open` does not know is answered there, in words.)
  if (tool !== "open") for (const key of Object.keys(given)) if (!Object.prototype.hasOwnProperty.call(properties, key)) delete given[key];
  for (const key of ["edits", "from"]) if (typeof given[key] === "string" && /^\s*[[{]/.test(given[key])) try { given[key] = JSON.parse(given[key]); } catch { /* (Then it is answered as what it is.) */ }
  if (tool === "change" && given.edits && typeof given.edits === "object" && !Array.isArray(given.edits)) given.edits = [given.edits];
  if (tool === "change" && "why" in given && typeof given.why !== "string") delete given.why;
  // (No edit is deeper than a list of points in a list of edits.)
  if (deeper(given, 8)) return {};
  for (const key of ["picture", "guide"]) if (key in given) given[key] = given[key] === true || given[key] === "true";
  return given;
}

// ---- Who may speak to it ----

const json = (res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers }); res.end(body === undefined ? "" : JSON.stringify(body)); };
/** Sent to this machine by its own name (a site whose name was made to lead here has another), and from this machine (a server that listens to the whole house does not lend this to it), and not handed on by a program here that others can reach (a tunnel says so in its headers). */
const HANDED_ON = ["forwarded", "x-forwarded-for", "x-forwarded-host", "via", "cf-connecting-ip"];
const fromHere = (req: IncomingMessage) => !HANDED_ON.some((h) => h in req.headers) && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? "") && /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(req.socket.remoteAddress ?? "");
const ownOrigin = ({ headers: { origin, host } }: IncomingMessage) => origin === undefined || origin === `http://${host}` || origin === `https://${host}`;
/** The browser itself says where a request comes from; a page cannot write this header. */
const site = (req: IncomingMessage) => req.headers["sec-fetch-site"];

class TooLarge extends Error {}
function bodyOf(req: IncomingMessage, most: number): Promise<unknown> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (b: Buffer) => { size += b.length; if (size > most) { parts.length = 0; fail(new TooLarge()); } else parts.push(b); });
    req.on("end", () => { try { done(JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch (e) { fail(e); } });
    req.on("error", fail);
  });
}

// ---- The link ----

interface Tab { id: string; /** The same for one tab of the browser from page to page. */ key: string; page: string; /** Whether it knows of a page before this one (link.ts). */ back: boolean; hidden: boolean; res: ServerResponse; /** What was done after its call had been answered without it. */ late: string[] }
interface Waiting { tab: Tab; tool: string; late: boolean; done(said: Said): void }
interface Message { id?: string | number | null; method?: unknown; params?: { name?: string; arguments?: unknown; protocolVersion?: string; clientInfo?: { name?: string; title?: string } } }

const STOPPED = "The person has ended the connection. What was changed stays, and they can take it back. Do not try again unless they ask you to.";
const COVERED = " Their tab is behind another one, where a browser works slowly: ask them to put it beside this chat.";

/** A handler to put before a server's own: `if (link(req, res)) return;`. `wait`: for a test that cannot wait so long. */
export function createSteerLink({ wait = WAIT_MS, things = JSON.parse(readFileSync(resolve(import.meta.dirname, "../lab/assets/studio/cards.json"), "utf8")) as Things, deal = () => 1 + Math.floor(Math.random() * 9999) } = {}) {
  /** The tabs that are connected, the one the person was last in first. */
  let tabs: Tab[] = [];
  /** Until when a tab is on its way: a link was given out, or a page went elsewhere. */
  let expected = 0;
  const waiting = new Map<string, Waiting>(), comers = new Set<(tab: Tab) => void>(), /** What each app called itself when it began, by its session. */ apps = new Map<string, string>();

  const send = (tab: Tab, event: string, data: unknown) => tab.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const toFront = (tab: Tab) => { tabs = [tab, ...tabs.filter((t) => t !== tab)]; };
  /** The next tab that comes, or null when none has in this time. */
  const arrival = (is: (tab: Tab) => boolean, ms: number) => new Promise<Tab | null>((done) => {
    const come = (tab: Tab) => { if (is(tab)) { clearTimeout(timer); comers.delete(come); done(tab); } }, timer = setTimeout(() => { comers.delete(come); done(null); }, Math.max(0, ms));
    comers.add(come);
  });

  function ask(tab: Tab, call: { tool: string; args: Record<string, unknown>; app: string }, ms: number): Promise<Said> {
    if ([...waiting.values()].filter((w) => w.tab === tab).length >= MOST_WAITING) return Promise.resolve({ text: "The page has more than enough to do already. Wait for the answers, then ask again.", error: true });
    return new Promise((done) => {
      const id = randomUUID(), makes = call.tool === "change" || call.tool === "undo";
      const w: Waiting = { tab, tool: call.tool, late: false, done(said) {
        clearTimeout(timer);
        waiting.delete(id);
        if (!w.late) done(said);
        else if (makes) tab.late.push(`${said.error ? "What you asked for before did not work" : "What you asked for before is done"}:\n${said.text.slice(0, 4000)}`);
      } }, timer = setTimeout(() => {
        w.late = true;
        done({ text: `${makes ? "It is still being made in the person's tab, and goes on. Do not send it again: call `look`, which waits for it and then shows it." : "The page is still busy. Call `look` again: it goes on waiting for it."}${tab.hidden ? COVERED : ""}` });
      }, ms);
      waiting.set(id, w);
      // (What cannot be sent is not waited for.)
      try { send(tab, "call", { id, ...call }); } catch (e) { w.done({ text: `That could not be sent to the page: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`, error: true }); }
    });
  }

  function gone(tab: Tab, why = "The page was closed, or went elsewhere, before that was done. Call `look` to see what is there."): void {
    if (!tabs.includes(tab)) return;
    tabs = tabs.filter((t) => t !== tab);
    // (It may only be loading anew: the next call waits a little for it.)
    if (why !== STOPPED) expected = Math.max(expected, Date.now() + 20_000);
    for (const w of [...waiting.values()]) if (w.tab === tab) w.done({ text: why, error: true });
  }

  async function open(args: Record<string, unknown>, app: string, home: string): Promise<Said> {
    const asked = addressOf(args, things, deal), until = Date.now() + wait, [tab] = tabs;
    if ("why" in asked) return { text: `Nothing was opened: ${asked.why}.`, error: true };
    if (asked.to === "back" && !tab?.back) return { text: `Nothing was opened: ${tab ? "their tab has had no other page before this one" : "no page of theirs is connected"}. Open a "place" or the "studio".`, error: true };
    if (!tab) {
      expected = Date.now() + 600_000;
      // (`ai`: the page asks the person at once whether they want this, card.ts.)
      const link = asked.to.includes("?") ? asked.to.replace("?", "?ai=1&") : asked.to.replace("studio.html", "studio.html?ai=1");
      return { text: `No page of theirs is connected yet, so the person has to open it. Give them this link and ask them to press "Let it" there:\n\n${home}${link}\n\nIt opens ${asked.says}. After you have given it to them call \`look\`, which waits up to ${Math.round(wait / 1000)} seconds for them.` };
    }
    const came = arrival((t) => t.key === tab.key && t !== tab, wait);
    expected = until + 60_000;
    send(tab, "go", { to: asked.to, app });
    const there = await came, where = asked.to === "back" ? "" : `${home}${asked.to}`;
    if (!there) return { text: `The person's tab is going there${where && ` (${where})`}, but the page has not come up yet. Call \`look\`, which waits for it. If it still does not come, ask them what they see.${tab.hidden ? COVERED : ""}` };
    toFront(there);
    const said = await ask(there, { tool: "look", args: {}, app }, Math.max(wait / 10, until - Date.now()));
    return { ...said, text: `The person is now ${asked.says}${where ? `: ${where}` : "."}\n\n${said.text}` };
  }

  async function use(tool: string, args: Record<string, unknown>, app: string, home: string): Promise<Said> {
    if (tool === "open") return open(args, app, home);
    const began = Date.now(), tab = tabs[0] ?? (expected > began ? await arrival(() => true, Math.min(wait, expected - began)) : null);
    if (!tab) return { text: `No page is connected. Call \`open\` for a new place or for the studio: it gives you a link for the person. Or ask them to press "Connect your AI" on the page they have open (${home}grove.html?seed=7 is a place, ${home}studio.html the studio).`, error: true };
    const said = await ask(tab, { tool, args, app }, Math.max(wait / 10, wait - (Date.now() - began))), late = tab.late.splice(0);
    return late.length ? { ...said, text: `${late.join("\n\n")}\n\n${said.text}` } : said;
  }

  async function answer({ id, method, params }: Message, app: string, home: string): Promise<unknown> {
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result }), no = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
    if (method === "initialize") return ok({ protocolVersion: PROTOCOLS.includes(params?.protocolVersion ?? "") ? params!.protocolVersion : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name: "biome", title: "Biome Graphics", version: "1.0.0" }, instructions: INSTRUCTIONS });
    if (method === "ping") return ok({});
    if (method === "tools/list") return ok({ tools: TOOLS });
    if (method !== "tools/call") return no(-32601, `no method ${String(method).slice(0, 60)}`);
    const tool = TOOLS.find((t) => t.name === params?.name)?.name;
    if (!tool) return no(-32602, `no tool ${String(params?.name).slice(0, 60)}; there are ${TOOLS.map((t) => t.name).join(", ")}`);
    const said = await use(tool, argsOf(tool, params?.arguments), app, home), text = said.text.length > MOST_TEXT ? `${said.text.slice(0, MOST_TEXT)} … (cut short: ask for less)` : said.text;
    return ok({ content: [{ type: "text", text }, ...(said.pictures ?? []).map((p) => ({ type: "image", data: p.data, mimeType: p.type }))], ...(said.error ? { isError: true } : {}) });
  }

  async function mcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!ownOrigin(req) || !["same-origin", "none", undefined].includes(site(req) as string | undefined)) return json(res, 403, { error: "not from another site" });
    const session = req.headers["mcp-session-id"] as string | undefined;
    if (req.method === "DELETE") { apps.delete(session ?? ""); return json(res, 200, {}); }
    // (No stream of the server's own is offered: every answer comes with its question.)
    if (req.method !== "POST") return json(res, 405, { error: "POST only" }, { allow: "POST, DELETE" });
    let body: unknown;
    try { body = await bodyOf(req, MOST_IN); } catch (e) {
      if (e instanceof TooLarge) return json(res, 413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "too large" } }, { connection: "close" });
      return json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "not JSON" } });
    }
    const all = (Array.isArray(body) ? body : [body]).filter((m): m is Message => !!m && typeof m === "object"), hello = all.find((m) => m.method === "initialize"), home = `http://${req.headers.host}/`;
    if (all.length > MOST_WAITING) return json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "too many at once" } });
    const fresh = hello ? randomUUID() : "", { title, name } = hello?.params?.clientInfo ?? {};
    if (hello) {
      if (apps.size > 200) apps.delete(apps.keys().next().value!);
      apps.set(fresh, String(title ?? name ?? "").slice(0, 60));
    }
    // (An app that began before this server was started again goes on: its session is only its name here.)
    const app = apps.get(fresh || (session ?? "")) ?? "", questions = all.filter((m) => typeof m.method === "string" && m.id !== undefined && m.id !== null);
    if (!questions.length) { res.writeHead(all.some((m) => typeof m.method === "string") ? 202 : 400).end(); return; }
    const answers = await Promise.all(questions.map((m) => answer(m, app, home)));
    json(res, 200, Array.isArray(body) ? answers : answers[0], hello ? { "mcp-session-id": fresh } : {});
  }

  async function fromTab(req: IncomingMessage, res: ServerResponse, path: string, q: URLSearchParams): Promise<void> {
    if (site(req) !== "same-origin" || !ownOrigin(req)) return json(res, 403, { error: "these pages only" });
    if (path === "/steer/tab" && req.method === "GET") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
      const id = randomUUID(), tab: Tab = { id, key: (q.get("key") ?? id).slice(0, 60), page: (q.get("page") ?? "").slice(0, 20), back: q.get("back") === "1", hidden: q.get("hidden") === "1", res, late: [] };
      if (tab.hidden) tabs.push(tab); else tabs.unshift(tab);
      expected = 0;
      send(tab, "hello", { id });
      const beat = setInterval(() => res.write(": still here\n\n"), 20_000).unref();
      res.on("close", () => { clearInterval(beat); gone(tab); });
      for (const come of [...comers]) come(tab);
      return;
    }
    if (req.method !== "POST") return json(res, 405, {}, { allow: "POST" });
    let body: Record<string, unknown>;
    try { body = Object(await bodyOf(req, MOST_FROM_TAB)) as Record<string, unknown>; } catch (e) { return json(res, e instanceof TooLarge ? 413 : 400, {}, { connection: "close" }); }
    const tab = tabs.find((t) => t.id === body.tab);
    if (!tab) return json(res, 410, {});
    if (path === "/steer/front") { tab.hidden = body.hidden === true; if (!tab.hidden) toFront(tab); }
    else if (path === "/steer/bye") gone(tab, STOPPED);
    else if (path === "/steer/answer") {
      const w = waiting.get(String(body.id)), pictures = (Array.isArray(body.pictures) ? body.pictures as Partial<Picture>[] : []).filter((p): p is Picture => typeof p?.data === "string" && (p.type === "image/jpeg" || p.type === "image/png"));
      if (w?.tab === tab) w.done({ text: String(body.text ?? ""), pictures, error: body.error === true });
    } else return json(res, 404, {});
    json(res, 200, {});
  }

  return function link(req: IncomingMessage, res: ServerResponse): boolean {
    const [path, query = ""] = (req.url ?? "").split("?");
    if (path !== "/mcp" && !path.startsWith("/steer/")) return false;
    if (!fromHere(req)) json(res, 403, { error: "this machine only" });
    else if (path === "/steer/here") res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" }).end(HERE);
    else (path === "/mcp" ? mcp(req, res) : fromTab(req, res, path, new URLSearchParams(query))).catch((e: unknown) => { if (res.headersSent) res.end(); else json(res, 500, { error: String(e instanceof Error ? e.message : e) }); });
    return true;
  };
}

/** For the servers on this machine (`vite`, `vite preview`), never for a build. */
export function steerLink(): Plugin {
  const link = createSteerLink(), put = ({ middlewares }: { middlewares: { use(handle: (req: IncomingMessage, res: ServerResponse, next: () => void) => void): unknown } }) => { middlewares.use((req, res, next) => { if (!link(req, res)) next(); }); };
  return { name: "biome-steer-link", apply: "serve", configureServer: put, configurePreviewServer: put };
}
