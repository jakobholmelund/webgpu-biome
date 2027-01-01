// Coverage for the last segment of a fertile blade. The stalk enters at the middle
// of the bottom row and the available width grows towards the tip. Keep branches
// inside that fan. The shader mirrors it and varies the breadth per stem.
export const HEADS = [
  { shape: "panicle", breadth: 0.054 },
  { shape: "spike", breadth: 0.03 },
  { shape: "plume", breadth: 0.048 },
  { shape: "cotton", breadth: 0.068 },
  { shape: "awn", breadth: 0.038 },
  { shape: "droop", breadth: 0.06 },
] as const;
export type SeedShape = "plain" | (typeof HEADS)[number]["shape"];

/** Fill just the extra slices of the leaf array. No canvas or external art. */
export function paintSeedHeads(pixels: Uint8Array, width: number, height: number): void {
  const stride = width * height * 4;
  for (const [layer, head] of HEADS.entries()) {
    const start = layer * stride;
    const data = pixels.subarray(start, start + stride);
    // A tapered stroke, with x measured from the centre and y up from the stalk.
    const stroke = (x0: number, y0: number, x1: number, y1: number, base: number, end: number) => {
      const ax = (0.5 + x0) * width, ay = y0 * height;
      const dx = (x1 - x0) * width, dy = (y1 - y0) * height;
      const radius = Math.max(base, end) + 1;
      const normal = 13 / (Math.hypot(dx, dy) * radius);
      const left = Math.max(0, Math.floor(ax + Math.min(0, dx) - radius));
      const right = Math.min(width, ax + Math.max(0, dx) + radius);
      const bottom = Math.max(0, Math.floor(ay + Math.min(0, dy) - radius));
      const top = Math.min(height, ay + Math.max(0, dy) + radius);
      for (let y = bottom; y < top; y++) for (let x = left; x < right; x++) {
        const u = x + 0.5 - ax, v = y + 0.5 - ay;
        const t = Math.min(1, Math.max(0, (u * dx + v * dy) / (dx * dx + dy * dy)));
        const d = Math.sqrt((u - dx * t) ** 2 + (v - dy * t) ** 2);
        const a = Math.min(1, Math.max(0, base + t * (end - base) + 0.7 - d));
        const offset = (y * width + x) * 4 + 3;
        if (a * 255 <= data[offset]) continue;
        // The outer grains catch light along one edge. Store the relief in the
        // same mid-grey detail channel as a leaf picture (sRGB 128 is neutral).
        const light = 109 + 36 * t + normal * (dx * v - dy * u);
        // Cotton fibres are pale even on a green stem.
        const floss = head.shape === "cotton" ? Math.max(0, Math.min(1, (y / height - 0.58) * 6)) : 0;
        data[offset - 3] = Math.round(light + 92 * floss);
        data[offset - 2] = Math.round(light + 38 * floss);
        data[offset - 1] = Math.min(255, Math.round(light + 106 * floss));
        data[offset] = Math.round(255 * a);
      }
    };
    // Below the last joint the UV clamps to this solid row, leaving the blade intact.
    data.fill(128);
    for (let i = 3; i < stride; i += 4) data[i] = i < width * 4 ? 255 : 0;
    stroke(0, 0, 0, 0.975, head.shape === "spike" ? 3 : 2.1, 1.25);
    if (head.shape === "panicle") {
      for (let i = 0; i < 10; i++) {
        const side = i % 2 ? 1 : -1;
        const y = 0.035 + i * 0.076;
        const x = side * (0.12 + Math.sin(i * 0.64) * 0.065);
        const top = y + 0.25 - 0.012 * i;
        stroke(0, y, x, top, 1.05, 0.7);
        stroke(x, top, x * 1.28, top + 0.093, 2.05, 0.55);
        stroke(x * 0.63, y + (top - y) * 0.63, x * 0.52, top + 0.06, 1.6, 0.45);
      }
    } else if (head.shape === "spike") {
      for (let i = 0; i < 15; i++) {
        const y = 0.07 + i * 0.054;
        const x = (i % 2 ? 1 : -1) * (0.056 + 0.11 * Math.sin(i * 0.22));
        stroke(0, y, x, y + 0.101, 2.3, 3.1);
        stroke(x, y + 0.101, x * 1.3, y + 0.166, 2.6, 0.2);
      }
    } else if (head.shape === "plume") {
      for (let i = 0; i < 47; i++) {
        const y = 0.055 + i * 0.016;
        const x = (i % 2 ? 1 : -1) * (0.066 + 0.16 * Math.sin(i * 0.068));
        stroke(0, y, x, y + 0.13 + 0.045 * Math.cos(i * 2.4), 3, 0.45);
      }
    } else if (head.shape === "awn") {
      // Dense grain ear (wheat, barley) with fine upward-sweeping awns.
      for (let i = 0; i < 14; i++) {
        const side = i % 2 ? 1 : -1;
        const y = 0.08 + i * 0.046;
        const x = side * (0.065 + 0.08 * Math.sin((i / 13) * Math.PI));
        stroke(0, y, x, y + 0.085, 2.5, 2.9);
        stroke(x, y + 0.085, x * 1.12 + side * 0.03, Math.min(0.99, y + 0.28 + 0.04 * (i % 3)), 1.0, 0.22);
      }
    } else if (head.shape === "droop") {
      // Arching, nodding panicle (oat, false oat, quaking grass) with pendulous spikelets.
      for (let i = 0; i < 11; i++) {
        const side = i % 2 ? 1 : -1;
        const y = 0.12 + i * 0.068;
        const reach = side * (0.14 + 0.12 * Math.sin((i / 10) * Math.PI));
        const apexY = Math.min(0.96, y + 0.16 - 0.008 * i);
        stroke(0, y, reach * 0.65, apexY, 1.0, 0.65);
        stroke(reach * 0.65, apexY, reach, apexY - 0.09, 1.2, 2.4);
        stroke(reach, apexY - 0.09, reach * 1.05, apexY - 0.16, 2.2, 0.5);
      }
    } else {
      for (let i = 0; i < 78; i++) {
        const a = i * 2.4;
        stroke(0, 0.7, 0.34 * Math.cos(a), 0.84 + 0.135 * Math.sin(a), 3.1, 0.35);
      }
    }
  }
}
