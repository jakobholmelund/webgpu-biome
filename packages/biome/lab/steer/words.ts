// What may be asked of a page, by a person's hand, a link, a file or a language model: a list of edits, each a word with
// a few numbers and names. One table (`Words`) says what an edit may hold. From it comes the check of what others send,
// how it is written into a link, the guide a model reads, and the schema a program is given.

export type Arg = { says: string; /** Taken where it is left out. Without it, the edit cannot do without it, unless `may`. */ usual?: number | string; may?: true } & (
  | { is: "number"; least: number; most: number; unit?: string; whole?: true }
  | { is: "word"; of: readonly string[] }
  | { is: "id"; /** A name they give, not one of what is there. */ theirs?: true }
  | { is: "points"; most: number }
);
export interface Word { says: string; args: Readonly<Record<string, Arg>> }
export type Words = Readonly<Record<string, Word>>;
export type Point = readonly [number, number];
/** One edit, read and found good. */
export interface Edit { do: string; [arg: string]: number | string | Point[] }

const ID = /^[A-Za-z][\w.-]{0,40}$/, tidy = (v: number) => Math.round(v * 100) / 100, own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const near = (word: string, of: readonly string[]) => of.find((o) => o.toLowerCase() === word.toLowerCase().replace(/[\s_-]/g, ""));
const list = (of: readonly string[]) => (of.length < 2 ? of.join("") : `${of.slice(0, -1).join(", ")} or ${of.at(-1)}`);

/** Reads what somebody sent as an edit. A number too large or too small is brought within its bounds; what is not understood comes back as a sentence that says so. */
export function readEdit(words: Words, sent: unknown): Edit | { why: string } {
  if (!sent || typeof sent !== "object" || Array.isArray(sent)) return { why: "an edit is an object such as { \"do\": \"clearing\", \"ahead\": 12, \"right\": 0 }" };
  const given = sent as Record<string, unknown>, name = typeof given.do === "string" ? near(given.do, Object.keys(words)) : undefined;
  if (!name) return { why: `there is no edit "${String(given.do).slice(0, 40)}"; there are ${list(Object.keys(words))}` };
  const out: Edit = { do: name }, { args } = words[name];
  for (const key of Object.keys(given)) if (key !== "do" && !own(args, key)) return { why: `${name} takes no "${key.slice(0, 40)}"; it takes ${list(Object.keys(args)) || "nothing"}` };
  for (const [key, arg] of Object.entries(args)) {
    const v = own(given, key) && given[key] !== null && given[key] !== "" ? given[key] : arg.usual;
    if (v === undefined) { if (arg.may) continue; return { why: `${name} needs "${key}" (${arg.says})` }; }
    if (arg.is === "number") {
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
      if (!Number.isFinite(n)) return { why: `"${key}" of ${name} is a number (${arg.says})` };
      const within = Math.min(arg.most, Math.max(arg.least, n));
      out[key] = arg.whole ? Math.round(within) : tidy(within);
    } else if (arg.is === "word") {
      const w = near(String(v), arg.of);
      if (!w) return { why: `"${key}" of ${name} is ${list(arg.of)}, not "${String(v).slice(0, 40)}"` };
      out[key] = w;
    } else if (arg.is === "id") {
      if (typeof v !== "string" || !ID.test(v)) return { why: `"${key}" of ${name} is a name such as "w3817"` };
      out[key] = v;
    } else {
      if (!Array.isArray(v) || v.length > arg.most || !v.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n)))) return { why: `"${key}" of ${name} is a list of at most ${arg.most} pairs of numbers, as [[10, 0], [30, 5]]` };
      out[key] = v.map(([a, b]) => [tidy(Math.min(999, Math.max(-999, a))), tidy(Math.min(999, Math.max(-999, b)))] as const);
    }
  }
  return out;
}

/** What was asked for and is not so: the numbers of an edit that were brought within their bounds. */
export function trimmed(words: Words, sent: unknown, read: Edit): string[] {
  return Object.entries(words[read.do].args).flatMap(([key, arg]) => {
    const v = Object(sent)[key] as unknown, n = typeof v === "string" ? Number(v) : v;
    if (arg.is !== "number" || v === "" || typeof n !== "number" || (n >= arg.least && n <= arg.most)) return [];
    return [`${key} ${tidy(n)} was asked for, ${read[key]} is the ${n > arg.most ? "most" : "least"}`];
  });
}

/** An edit as a few words for a link: its name, then what it takes in the table's order; what is as usual at the end is left out. */
export function spell(words: Words, edit: Edit): string {
  const said = Object.entries(words[edit.do].args).map(([key, arg]) => { const v = edit[key]; return v === undefined || v === arg.usual ? "" : Array.isArray(v) ? v.map((p) => p.join("/")).join("/") : String(v); });
  while (said.length && said.at(-1) === "") said.pop();
  return [edit.do, ...said].join(",");
}
export function unspell(words: Words, text: string): Edit | { why: string } {
  const [name = "", ...said] = text.slice(0, 600).split(",").map((s) => s.trim()), known = near(name, Object.keys(words));
  if (!known) return readEdit(words, { do: name });
  const args = Object.entries(words[known].args), given: Record<string, unknown> = { do: known };
  if (said.length > args.length) return { why: `${known} takes ${args.length} things, not ${said.length}` };
  for (const [i, [key, arg]] of args.entries()) {
    if (!said[i]) continue;
    const n = said[i].split("/").map(Number);
    given[key] = arg.is === "points" ? Array.from({ length: Math.ceil(n.length / 2) }, (_, k) => n.slice(2 * k, 2 * k + 2)) : said[i];
  }
  return readEdit(words, given);
}

const said = (key: string, arg: Arg) => `${key}: ${arg.is === "number" ? `${arg.least} to ${arg.most}${arg.unit ? ` ${arg.unit}` : ""}` : arg.is === "word" ? arg.of.join(" | ") : arg.is === "id" ? (arg.theirs ? "a name of your own" : "a name from look") : "[[ahead, right], ...]"}${arg.usual !== undefined ? `, usually ${arg.usual}` : arg.may ? ", may be left out" : ""}. ${arg.says}`;
/** The table as a page to read. */
export const guideOf = (words: Words) => Object.entries(words).map(([name, { says, args }]) => [`${name}: ${says}`, ...Object.entries(args).map(([k, a]) => `  ${said(k, a)}`)].join("\n")).join("\n\n");
/** And as a JSON schema of one edit. */
export const schemaOf = (words: Words) => ({
  oneOf: Object.entries(words).map(([name, { says, args }]) => ({
    type: "object", description: says, additionalProperties: false, required: ["do", ...Object.entries(args).filter(([, a]) => a.usual === undefined && !a.may).map(([k]) => k)],
    properties: { do: { const: name }, ...Object.fromEntries(Object.entries(args).map(([k, a]) => [k, { description: a.says, ...(a.usual !== undefined ? { default: a.usual } : {}), ...(a.is === "number" ? { type: a.whole ? "integer" : "number", minimum: a.least, maximum: a.most } : a.is === "word" ? { type: "string", enum: a.of } : a.is === "id" ? { type: "string" } : { type: "array", maxItems: a.most, items: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 } }) }])) },
  })),
});
