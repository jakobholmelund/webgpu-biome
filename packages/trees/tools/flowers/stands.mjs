// The stands and cameras of cost.mjs, the same trees on every run.

function random(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Up to `n` trees on the ground that a camera at the origin sees, looking down -z, `near` to `far` m off. */
function wedge(n, near, far, half, heights, kinds, seed) {
  const r = random(seed);
  const out = [];
  for (let tries = 0; out.length < n && tries < 90000; tries++) {
    const d = Math.sqrt(near * near + r() * (far * far - near * near));
    const a = (r() * 2 - 1) * half;
    const x = d * Math.sin(a);
    const z = -d * Math.cos(a);
    const i = out.length;
    const height = heights[i % heights.length];
    if (out.some((q) => Math.hypot(q.x - x, q.z - z) < 0.3 * (q.height + height))) continue;
    out.push({ x, y: 0, z, species: i % kinds, seed: (i % heights.length) + 3, height, yaw: r() * 6.28 });
  }
  return out;
}

const shapesOf = (kinds, heights) => heights.flatMap((height, i) => Array.from({ length: kinds }, (_, species) => ({ species, seed: i + 3, height })));

export function stand(view, species = ["Southern magnolia"]) {
  const k = species.length;
  if (view === "close" || view === "face") {
    return {
      species,
      trees: [{ x: 0, y: 0, z: 0, species: 0, seed: 3, height: 7, yaw: 0 }],
      shapes: shapesOf(k, [7]),
      view: { from: [0, 1.65, 3], to: [0, 3.9, 0], fov: 60 },
      ...(view === "face" ? { face: 0.45 } : {}),
    };
  }
  if (view === "group") {
    const heights = [7, 9, 12, 16, 20];
    return { species, trees: wedge(20, 22, 50, 0.6, heights, k, 5), shapes: shapesOf(k, heights), view: { from: [0, 1.65, 0], to: [0, 6, -30], fov: 50 } };
  }
  if (view === "stand") {
    const heights = [6, 7, 9, 11, 14];
    return { species, trees: wedge(240, 40, 260, 0.72, heights, k, 9), shapes: shapesOf(k, heights), view: { from: [0, 1.65, 0], to: [0, 5, -100], fov: 60 } };
  }
  throw new Error(`no view "${view}": face, close, group or stand`);
}
