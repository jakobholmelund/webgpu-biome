// What is said when something is given wrongly: what is wrong, and what to do about it.

export type CloudsCode =
  | "no-webgpu" | "compatibility" | "lost" | "disposed"
  | "time" | "milliseconds" | "sun" | "date" | "place" | "weather" | "hour" | "quality" | "budget" | "visibility" | "night-twice"
  | "over" | "camera" | "shade" | "shapes" | "no-scene";

/** A mistake, as a sentence for a person and a `code` for a program. */
export class CloudsError extends Error {
  readonly code: CloudsCode;
  constructor(code: CloudsCode, text: string) {
    super(`webgpu-clouds: ${text}`);
    this.name = "CloudsError";
    this.code = code;
  }
}

/** What was given, short enough to stand in a sentence. */
export function shown(v: unknown): string {
  if (typeof v === "string") return `"${v.length > 40 ? `${v.slice(0, 40)}…` : v}"`;
  if (typeof v === "number" || v === null || v === undefined || typeof v === "boolean") return String(v);
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString() : "a Date that is no date";
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    const all = Array.from(v as ArrayLike<unknown>);
    return `(${all.slice(0, 4).map((n) => (typeof n === "string" ? shown(n) : String(n))).join(", ")}${all.length > 4 ? ", …" : ""})`;
  }
  const { x, y, z } = v as { x?: unknown; y?: unknown; z?: unknown };
  if (x !== undefined && y !== undefined && z !== undefined) return `(${String(x)}, ${String(y)}, ${String(z)})`;
  return typeof v === "object" ? (Object.keys(v).length ? `{ ${Object.keys(v).slice(0, 4).join(", ")} }` : "{}") : `a ${typeof v}`;
}

/** How many letters must be put in, taken out or changed to make one word of the other. */
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

/** The name that was most likely meant, or none: at most 3 letters off, and never more than half the word. */
export function nearest(name: string, names: readonly string[]): string | undefined {
  const word = name.trim().toLowerCase();
  let best: string | undefined, least = Math.min(3, Math.floor(word.length / 2)) + 1;
  for (const n of names) { const d = apart(word, n.toLowerCase()); if (d < least) { best = n; least = d; } }
  return best;
}

const meant = (name: unknown, names: readonly string[]) => {
  const near = typeof name === "string" ? nearest(name, names) : undefined;
  return `${near ? ` Did you mean "${near}"?` : ""} There are: ${names.join(", ")}.`;
};
const HOURS = /^(dawn|sunrise|morning|noon|evening|sunset|dusk|twilight|night|midnight)$/i;

/** Every sentence there is. What is marked (told) is a circumstance: say it once on the console. The others are thrown. */
export const says = {
  noWebgpu: () => new CloudsError("no-webgpu", "This browser gives no WebGPU, and there is no WebGL version. Show a picture instead: sky.ready rejects, so do it in its catch()."),
  compatibility: () => new CloudsError("compatibility", "This graphics card offers only WebGPU's compatibility mode, which the clouds cannot use. Show a picture instead: sky.ready rejects, so do it in its catch()."),
  time: (time: unknown) => new CloudsError("time", `update() needs \`time\` in seconds, got ${shown(time)}. Give it a number that grows, such as performance.now() / 1000.`),
  /** (told) */
  milliseconds: () => new CloudsError("milliseconds", "`time` runs about 1000 times too fast: is it in milliseconds? Divide it by 1000."),
  way: (what: string, way: unknown) => new CloudsError("sun", `\`${what}\` must be a direction [x, y, z] with y up, got ${shown(way)}. ${what.startsWith("moon") ? "Give the moon of skyOf({ date, latitude, longitude }), or { toward: [x, y, z] }." : "Use sunDirection(elevation, azimuth) or skyOf({ date, latitude, longitude })."}`),
  moment: (at: unknown) => new CloudsError("date", `skyOf() needs a moment and a place, got ${shown(at)}. Give it { date, latitude, longitude }, or { day, hour, latitude } for a game without a year.`),
  date: (date: unknown) => new CloudsError("date", `\`date\` must be a Date or milliseconds since 1970 (UTC), got ${shown(date)}. Use new Date("2026-06-21T20:30:00Z"): the Z at its end makes it the same moment on every machine.`),
  hourOfDay: (day: unknown, hour: unknown) => new CloudsError("date", `\`day\` is the day of the year (1 to 366) and \`hour\` the hour by the sun (0 to 24, 12 when it is highest), got ${shown(day)} and ${shown(hour)}. Give both as numbers.`),
  age: (age: unknown) => new CloudsError("date", `\`age\` must be days since the new moon, 0 to 29.5, got ${shown(age)}. Leave it out for a full moon.`),
  latitude: (latitude: unknown, longitude?: unknown) =>
    new CloudsError("place", `\`latitude\` must be a number, degrees north, -90 to 90, got ${shown(latitude)}. ${typeof latitude === "number" && Math.abs(latitude) <= 180 && typeof longitude === "number" && Math.abs(longitude) <= 90 ? "Are latitude and longitude the wrong way round?" : "South of the equator it is below 0."}`),
  longitude: (longitude: unknown) => new CloudsError("place", `\`longitude\` must be a number, degrees east, -180 to 360, got ${shown(longitude)}. West of Greenwich it is below 0.`),
  /** `names` are the weathers there are. An hour of the day among them is a mistake of its own. */
  weather: (name: unknown, names: readonly string[]) =>
    typeof name === "string" && HOURS.test(name.trim())
      ? new CloudsError("hour", `"${name.trim()}" is an hour, not a weather. Give \`sun\` its place for that hour, with skyOf({ date, latitude, longitude }), and keep the weather.`)
      : new CloudsError("weather", `There is no weather ${shown(name)}.${meant(name, names)}`),
  quality: (name: unknown, names: readonly string[]) => new CloudsError("quality", `There is no quality ${shown(name)}.${meant(name, names)}`),
  budget: (ms: unknown) => new CloudsError("budget", `\`budget\` must be milliseconds of the graphics card, more than 0, got ${shown(ms)}. Leave it out for 4.`),
  visibility: (m: unknown) => new CloudsError("visibility", `\`visibility\` must be metres, more than 0, got ${shown(m)}. Leave it out for the air's own.`),
  nightTwice: () => new CloudsError("night-twice", "`night` lets the sun go down by itself, and an air with isNight darkens it once more. Give an air of the day, such as CLEAR_DAY, or leave `night` out."),
  over: () => new CloudsError("over", "over() needs a sky that can be flown through. Make it with createSky(renderer, { anywhere: true })."),
  camera: () => new CloudsError("camera", "The clouds need a PerspectiveCamera: an orthographic one has no eye to look from. Give update() and over() a PerspectiveCamera."),
  shadeLate: () => new CloudsError("shade", "This light was drawn before it got the clouds' shadow, and three.js keeps what it had first. Call shade(light) before the light is first drawn."),
  shadeTwice: () => new CloudsError("shade", "This light has the shadow of another sky, and three.js keeps the first it was given. Give a new sky a new light."),
  /** (told) */
  shapes: (address: string) => new CloudsError("shapes", `Storm shapes were not found at ${address}, so there are no storms. With Vite add webgpu-clouds to optimizeDeps.exclude, or give \`shapes\`, the folder's address.`),
  /** (told) */
  disposed: () => new CloudsError("disposed", "This sky was disposed, so update() does nothing. Make a new one with createSky, or stop calling it."),
  /** (told) */
  lost: () => new CloudsError("lost", "The graphics card was lost. Make the renderer and the sky anew."),
  /** (told) */
  noScene: () => new CloudsError("no-scene", "sky.mesh is in no scene, so the clouds are not seen. Call scene.add(sky.mesh)."),
};

/** Tells each kind of thing once, however often it happens. One for each sky. */
export function teller(tell: (text: string) => void): (what: CloudsError) => void {
  const told = new Set<CloudsCode>();
  return (what) => { if (!told.has(what.code)) { told.add(what.code); tell(what.message); } };
}

type Way = [number, number, number];
/** A direction as an array or a Vector3, made 1 long. Throws a sentence for what is none. */
export function wayOf(way: unknown, what = "sun"): Way {
  const v = way as { x: number; y: number; z: number; length?: number } & ArrayLike<number>;
  const listed = Array.isArray(way) || ArrayBuffer.isView(way);
  if (typeof way !== "object" || way === null || (listed && v.length !== 3)) throw says.way(what, way);
  const x = listed ? v[0] : v.x, y = listed ? v[1] : v.y, z = listed ? v[2] : v.z;
  const long = typeof x === "number" && typeof y === "number" && typeof z === "number" ? Math.hypot(x, y, z) : 0;
  if (!(long > 0 && long < Infinity)) throw says.way(what, way);
  return [x / long, y / long, z / long];
}

/** Whether a clock is in milliseconds by mistake: how far it went, beside how long that truly took (both in what should be seconds). */
export const inMilliseconds = (went: number, took: number) => took > 0 && went / took > 900 && went / took < 1100;
