#!/usr/bin/env node
// Strips WGSL `//` line comments inside `/* wgsl */` template literals in compiled `lib/**/*.js`.
// Preserves indentation, `${...}` interpolations, and all non-WGSL JS strings/URLs; checks bracket balance.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

/** Strips WGSL line comments from a raw template literal chunk without disturbing indentation. */
export function stripWgslChunk(chunk) {
  const lines = chunk.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const idx = line.indexOf("//");
    if (idx < 0) {
      out.push(line);
      continue;
    }
    const before = line.slice(0, idx);
    // Drop whole line if it held only whitespace and a comment.
    if (/^[ \t]*$/.test(before)) continue;
    out.push(before.replace(/[ \t]+$/, ""));
  }
  return out.join("\n");
}

/** Verifies balanced `{}`, `()`, and `[]` in WGSL source text. */
export function checkBrackets(text) {
  const stack = [];
  const pairs = { "{": "}", "(": ")", "[": "]" };
  const closing = new Set(Object.values(pairs));
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
      continue;
    }
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (closing.has(ch)) {
      if (stack.pop() !== ch) return `unmatched '${ch}' at offset ${i}`;
    }
  }
  return stack.length ? `unclosed '${stack.join("")}'` : null;
}

/** Scans JS source for wgsl-tagged template literals and strips comments inside raw segments only. */
export function stripWgslInJs(source) {
  let out = "";
  let i = 0;
  let strippedCount = 0;

  const copyString = (quote) => {
    out += quote;
    i++;
    while (i < source.length) {
      const ch = source[i];
      out += ch;
      i++;
      if (ch === "\\" && i < source.length) {
        out += source[i];
        i++;
      } else if (ch === quote) break;
    }
  };

  const copyTemplate = (strip) => {
    out += "`";
    i++;
    let chunk = "";
    const flushChunk = () => {
      if (!chunk) return;
      if (strip) {
        const cleaned = stripWgslChunk(chunk);
        if (cleaned !== chunk) strippedCount++;
        out += cleaned;
      } else {
        out += chunk;
      }
      chunk = "";
    };
    while (i < source.length) {
      const ch = source[i];
      if (ch === "\\" && i + 1 < source.length) {
        chunk += ch + source[i + 1];
        i += 2;
        continue;
      }
      if (ch === "$" && source[i + 1] === "{") {
        flushChunk();
        out += "${";
        i += 2;
        copyBalancedExpr();
        continue;
      }
      if (ch === "`") {
        flushChunk();
        out += "`";
        i++;
        return;
      }
      chunk += ch;
      i++;
    }
    flushChunk();
  };

  const copyBalancedExpr = () => {
    let depth = 1;
    while (i < source.length && depth > 0) {
      const ch = source[i];
      const next = source[i + 1];
      if (ch === "'" || ch === '"') { copyString(ch); continue; }
      if (ch === "/" && next === "/") {
        while (i < source.length && source[i] !== "\n") { out += source[i]; i++; }
        continue;
      }
      if (ch === "/" && next === "*") {
        const close = source.indexOf("*/", i + 2);
        const end = close < 0 ? source.length : close + 2;
        const comment = source.slice(i, end);
        out += comment;
        i = end;
        if (comment === "/* wgsl */") {
          while (i < source.length && /\s/.test(source[i])) { out += source[i]; i++; }
          if (source[i] === "`") copyTemplate(true);
        }
        continue;
      }
      if (ch === "`") { copyTemplate(false); continue; }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      out += ch;
      i++;
    }
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "'" || ch === '"') { copyString(ch); continue; }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") { out += source[i]; i++; }
      continue;
    }
    if (ch === "/" && next === "*") {
      const close = source.indexOf("*/", i + 2);
      const end = close < 0 ? source.length : close + 2;
      const comment = source.slice(i, end);
      out += comment;
      i = end;
      if (comment === "/* wgsl */") {
        while (i < source.length && /\s/.test(source[i])) { out += source[i]; i++; }
        if (source[i] === "`") copyTemplate(true);
      }
      continue;
    }
    if (ch === "`") { copyTemplate(false); continue; }
    out += ch;
    i++;
  }
  return { code: out, strippedCount };
}

function listJs(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJs(full));
    else if (entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const targetDir = resolve(process.argv[2] ?? "lib");
  let beforeRaw = 0, afterRaw = 0, beforeGz = 0, afterGz = 0, filesChanged = 0;
  for (const file of listJs(targetDir)) {
    const orig = readFileSync(file, "utf8");
    const { code, strippedCount } = stripWgslInJs(orig);
    beforeRaw += Buffer.byteLength(orig);
    afterRaw += Buffer.byteLength(code);
    beforeGz += gzipSync(orig).length;
    afterGz += gzipSync(code).length;
    if (strippedCount > 0 && code !== orig) {
      writeFileSync(file, code);
      filesChanged++;
    }
  }
  // Check bracket balance on every exported WGSL string in the compiled lib.
  const shaderMod = await import(join(targetDir, "shaders.js"));
  const domesMod = await import(join(targetDir, "forms/domes.js"));
  const all = { ...shaderMod, DOMES_LAYER_WGSL: domesMod.DOMES_LAYER_WGSL };
  const problems = [];
  for (const [k, v] of Object.entries(all)) {
    if (typeof v === "string" && k.includes("WGSL")) {
      const err = checkBrackets(v);
      if (err) problems.push(`${k}: ${err}`);
    }
  }
  if (problems.length) {
    for (const p of problems) console.error("WGSL bracket error:", p);
    process.exit(1);
  }
  console.log(
    `strip-wgsl: ${filesChanged} files stripped; raw ${(beforeRaw / 1024).toFixed(1)} -> ${(afterRaw / 1024).toFixed(1)} kB (${((1 - afterRaw / beforeRaw) * 100).toFixed(1)}% saved); gzip ${(beforeGz / 1024).toFixed(1)} -> ${(afterGz / 1024).toFixed(1)} kB (${((1 - afterGz / beforeGz) * 100).toFixed(1)}% saved)`,
  );
}
