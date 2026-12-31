import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { checkBrackets, stripWgslChunk, stripWgslInJs } from "../tools/strip-wgsl.mjs";

test("stripWgslChunk removes line comments and comment-only lines while keeping indentation", () => {
  const src = [
    "  // header comment",
    "  let a = 1.0; // inline note",
    "    let b = a + 2.0;",
    "  if (b > 0.0) {",
    "    // nested comment",
    "    return b;",
    "  }",
  ].join("\n");
  const out = stripWgslChunk(src);
  assert.equal(out, [
    "  let a = 1.0;",
    "    let b = a + 2.0;",
    "  if (b > 0.0) {",
    "    return b;",
    "  }",
  ].join("\n"));
  assert.equal(checkBrackets(out), null);
});

test("stripWgslInJs leaves JS strings, URLs, and non-WGSL templates untouched and handles interpolations", () => {
  const url = "https://example.com/a//b";
  const js = `
const u = "${url}";
const plain = \`hello // keep me\`;
const code = /* wgsl */ \`
  // remove me
  fn f() -> f32 {
    let urlLike = \${JSON.stringify("${url}")}; // trailing
    return \${true ? /* wgsl */ \`1.0 // inner\` : "2.0"};
  }
\`;
`;
  const { code, strippedCount } = stripWgslInJs(js);
  assert.ok(strippedCount > 0);
  assert.ok(code.includes(`"${url}"`));
  assert.ok(code.includes("hello // keep me"));
  assert.ok(!code.includes("// remove me"));
  assert.ok(!code.includes("// trailing"));
  assert.ok(!code.includes("// inner"));
  assert.ok(code.includes("  fn f() -> f32 {"));
  assert.ok(code.includes("1.0"));
});

test("checkBrackets catches mismatched or unclosed delimiters", () => {
  assert.equal(checkBrackets("fn a(x: f32) { let y = vec2<f32>(x, 1.0); }"), null);
  assert.ok(checkBrackets("fn a() { let x = (1.0; }") !== null);
  assert.ok(checkBrackets("fn a() { let x = 1.0; ") !== null);
});

test("compiled lib/ WGSL shaders have balanced brackets when built", async () => {
  const libShaders = resolve(import.meta.dirname, "../lib/shaders.js");
  if (!existsSync(libShaders)) return;
  const mod = await import(libShaders);
  for (const [k, v] of Object.entries(mod)) {
    if (typeof v === "string" && k.includes("WGSL")) {
      assert.equal(checkBrackets(v), null, `${k} bracket mismatch`);
    }
  }
});
