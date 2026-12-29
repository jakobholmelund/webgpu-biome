#!/usr/bin/env node
// A slab of cloud 300 m thick under a sun straight over it, worked out on the processor by other code than the lab's (reference.ts):
// how bright its underside is seen from straight below. `node tools/yardstick.mjs --prove` must come to the same.

const SIGMA = 0.085, DEEP = 300, PEAK = 0.992, PEAKS = [PEAK, 0.985, 0.97, 0.95], G = 0.57571, ALPHA = 24.538, BROAD = 0.49128;
const hg = (c, g) => (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * c) ** 1.5);
const phase = (c, peak) => (1 - BROAD) * hg(c, peak) + (BROAD * hg(c, G) * (1 + ALPHA * c * c)) / (1 + (ALPHA * (1 + 2 * G * G)) / 3);
// The broad part's angles from a table of its sum, not by trial as the shader does it.
const N = 20000, table = new Float64Array(N + 1);
for (let i = 1; i <= N; i++) { const c = -1 + (2 * (i - 0.5)) / N; table[i] = table[i - 1] + hg(c, G) * (1 + ALPHA * c * c); }
const broad = () => { const u = Math.random() * table[N]; let a = 0, b = N; while (b - a > 1) { const m = (a + b) >> 1; if (table[m] < u) a = m; else b = m; } return -1 + (2 * (a + (u - table[a]) / (table[b] - table[a]))) / N; };
const peak = () => { const s = (1 - PEAK * PEAK) / (1 - PEAK + 2 * PEAK * Math.random()); return (1 + PEAK * PEAK - s * s) / (2 * PEAK); };

/** Follows a way up from the eye, and adds what the sun gives at every droplet: here all of it, times what is left of it, not one or nothing. */
export function slab(paths = 200000) {
  let sum = 0, squares = 0;
  for (let i = 0; i < paths; i++) {
    let z = 0, w = 1, got = 0, throws = 0;
    for (;;) {
      z += (w * -Math.log(1 - Math.random())) / SIGMA;
      if (z <= 0 || z >= DEEP) break;
      throws++;
      got += Math.exp(-SIGMA * (DEEP - z)) * phase(w, PEAKS[Math.min(throws, 4) - 1]);
      const c = Math.random() < BROAD ? broad() : peak();
      w = w * c + Math.sqrt(Math.max(0, 1 - w * w) * Math.max(0, 1 - c * c)) * Math.cos(2 * Math.PI * Math.random());
    }
    sum += got; squares += got * got;
  }
  const mean = sum / paths;
  return { mean, unsure: Math.sqrt((squares / paths - mean * mean) / paths) };
}
if (import.meta.main) { const { mean, unsure } = slab(); console.log(`below the slab: ${mean.toFixed(5)}, give or take ${unsure.toFixed(5)}`); }
