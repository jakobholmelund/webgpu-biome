// node tools/pack-rough.mjs overhead-A.jpg overhead-B.jpg
// Bake two 50 cm reference patches into a periodic GPU material. ImageMagick
// only decodes the inputs. All filtering and fitting use linear samples.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const n = 512, pitch = 600;
const sources = process.argv.slice(2);
if (sources.length !== 2) throw Error("Expected two overhead reference paths");
const linear = Float32Array.from({ length: 256 }, (_, i) => i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4);
const patches = sources.map(path => {
  const side = Number(execFileSync("magick", ["identify", "-format", "%w", path]));
  const src = execFileSync("magick", [path, "-depth", "8", "rgb:-"], { maxBuffer: 128 << 20 });
  if (src.length !== side * side * 3) throw Error("Expected square RGB reference");
  const out = new Float32Array(pitch * pitch * 3);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const u = Math.floor(x * pitch / side), v = Math.floor(y * pitch / side);
    const count = i => Math.ceil((i + 1) * side / pitch) - Math.ceil(i * side / pitch);
    const weight = 1 / (count(u) * count(v));
    for (let c = 0; c < 3; c++) out[(v * pitch + u) * 3 + c] += linear[src[(y * side + x) * 3 + c]] * weight;
  }
  return out;
});
const pixels = n * n;
const rgba = Buffer.alloc(8 * pixels);
const height = new Float32Array(pixels);
const saturate = x => Math.min(1, Math.max(0, x));
const ramp = x => { const t = saturate(x); return t * t * (3 - 2 * t); };
const mean = [0, 0, 0];
const colors = new Float32Array(pixels * 3);
// Cross the wraps at different locations. Preserve contrast by favouring
// a single patch locally, with overlap on both axes at the wrap.
for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
  const i = y * n + x;
  const a = x * 2 * Math.PI / n, b = y * 2 * Math.PI / n;
  const mix = ramp(0.5 + Math.cos(a + 2 * Math.sin(b * 2)) + 0.6 * Math.cos(3 * b - a));
  for (let p = 0; p < 2; p++) {
    const u = (x + p * 237) % n, v = (y + p * 191) % n;
    const wx = ramp(u / (pitch - n)), wy = ramp(v / (pitch - n));
    for (let j = 0; j <= 1; j++) for (let k = 0; k <= 1; k++) {
      const w = (k ? 1 - wx : wx) * (j ? 1 - wy : wy) * (p ? mix : 1 - mix);
      if (!w) continue;
      const pos = ((v + j * n) * pitch + u + k * n) * 3;
      for (let c = 0; c < 3; c++) colors[i * 3 + c] += w * patches[p][pos + c];
    }
  }
  for (let c = 0; c < 3; c++) mean[c] += colors[i * 3 + c] / pixels;
}
// Infer depth from local contrast. Keep the shaded gaps out of the
// albedo as much as possible so light can move across the surface.
for (let i = 0; i < pixels; i++) {
  const g = colors[i * 3 + 1] / mean[1];
  height[i] = saturate(0.5 + (Math.sqrt(g) - 0.95) * 0.82);
  for (let c = 0; c < 3; c++) {
    const relative = colors[i * 3 + c] / mean[c];
    rgba[4 * i + c] = 128 * Math.min(1.99, Math.max(0.28, 1 + (g - 1) * 0.54 + (relative - g) * 0.23));
  }
  rgba[4 * i + 3] = height[i] * 255;
}
const h = (x, y) => height[((y + n) % n) * n + ((x + n) % n)];
for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
  const i = (y * n + x + pixels) * 4;
  const dx = h(x - 1, y) - h(x + 1, y), dz = h(x, y - 1) - h(x, y + 1);
  const scale = 127 / Math.hypot(dx, dz, 0.85);
  const around = (h(x - 3, y) + h(x + 3, y) + h(x, y - 3) + h(x, y + 3)) / 4;
  rgba[i] = 128 + dx * scale;
  rgba[i + 1] = 128 + dz * scale;
  rgba[i + 2] = 216 - 84 * h(x, y);
  rgba[i + 3] = 255 - 130 * Math.max(0, around - h(x, y));
}
for (let i = 0; i < rgba.length; i++) rgba[i] = Math.min(255, Math.round(rgba[i] / 4) * 4);
writeFileSync(new URL("../src/rough.bin", import.meta.url), deflateSync(rgba, { level: 9 }));
