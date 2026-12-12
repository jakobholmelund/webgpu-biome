import type { CambiumTwigs } from "./simulate.ts";

/**
 * Share space above and below a branch between its terminal sprays. Test
 * pitch changes in the shoot's vertical plane against the occupied crown.
 * Keep the attachment, length, azimuth and primary leader intact.
 */
export function spreadShoots(
  t: CambiumTwigs, order: Uint8Array, base: number, height: number, radius: number,
  response: number, hang: number,
): void {
  if (!response || t.count < 2) return;
  let total = 0, reach = 0;
  for (let i = 0; i < t.count; i++) {
    total += t.scale[i];
    reach = Math.max(reach, t.scale[i]);
  }
  // Trilinear deposits avoid seams as tips cross a cell boundary. Bound the
  // grid even when a very tall tree has only a few short terminal shoots.
  const extent = radius + reach;
  const cell = Math.max(0.08, 0.56 * total / t.count, extent / 24, (height + reach) / 48);
  const width = Math.ceil(2 * extent / cell) + 3;
  const rows = Math.ceil((height + 2 * reach) / cell) + 3;
  const stride = width * width;
  const space = new Float32Array(stride * rows);
  function density(i: number, dx: number, dy: number, dz: number, deposit: number) {
    const run = 0.68 * t.scale[i];
    const x = (t.x[i] + run * dx + extent) / cell + 1;
    const y = (t.y[i] + run * dy + reach) / cell + 1;
    const z = (t.z[i] + run * dz + extent) / cell + 1;
    const a = Math.floor(x), b = Math.floor(y), c = Math.floor(z);
    let sum = 0;
    for (let u = 0; u <= 1; u++) for (let v = 0; v <= 1; v++) for (let w = 0; w <= 1; w++) {
      const k = (b + v) * stride + (a + u) * width + c + w;
      const weight = (u ? x-a : 1-x+a) * (v ? y-b : 1-y+b) * (w ? z-c : 1-z+c);
      if (deposit) space[k] += weight * deposit;
      else sum += space[k] * weight;
    }
    return sum;
  }

  for (let i = 0; i < t.count; i++) density(i, t.dx[i], t.dy[i], t.dz[i], 1);
  for (let i = 0; i < t.count; i++) {
    if (!order[t.nodeIndex[i]]) continue;
    const x = t.dx[i], y = t.dy[i], z = t.dz[i];
    const horizontal = Math.hypot(x, z);
    if (horizontal < 0.08) continue;
    // Do not compete against oneself. Each selected exit is reserved before
    // the next shoot evaluates its candidates, so a whole tier cannot move
    // in lockstep into the same opening.
    density(i, x, y, z, -1);
    const crowd = density(i, x, y, z, 0);
    if (crowd < 0.08) {
      density(i, x, y, z, 1);
      continue;
    }
    const pitch = Math.atan2(y, horizontal);
    const ax = x / horizontal, az = z / horizontal;
    let best = crowd, chosen = pitch;
    const preference = t.sky[i] - hang + (t.seedVar[i] - 0.5) * 0.6;
    for (let j = -3; j <= 3; j++) {
      if (!j) continue;
      const turn = j * 0.36 * response;
      const angle = pitch + turn;
      if (Math.abs(angle) > 1.48) continue;
      const dy = Math.sin(angle), flat = Math.cos(angle);
      const tip = t.y[i] + dy * t.scale[i];
      if (tip < base || tip > height) continue;
      const cost = density(i, ax * flat, dy, az * flat, 0)
        + (0.28 + 0.09 * crowd) * turn * turn - 0.10 * preference * turn;
      if (cost < best) { best = cost; chosen = angle; }
    }
    if (chosen !== pitch) {
      const flat = Math.cos(chosen), rise = Math.sin(chosen);
      t.dx[i] = ax * flat;
      t.dy[i] = rise;
      t.dz[i] = az * flat;
      t.ux[i] = -ax * rise;
      t.uy[i] = flat;
      t.uz[i] = -az * rise;
    }
    density(i, t.dx[i], t.dy[i], t.dz[i], 1);
  }
}

// Retain more growth on the open edge and at the top. Sky exposure alone
// would shorten the outer skirt in a dense stand, including lit gaps.
export function reduceInnerShoots(
  t: CambiumTwigs, order: Uint8Array, base: number, height: number, radius: number, response: number,
): void {
  const depth = Math.max(0.1, height - base);
  for (let i = 0; i < t.count; i++) {
    if (!order[t.nodeIndex[i]]) continue;
    const radial = Math.hypot(t.x[i], t.z[i]) / Math.max(radius, 0.1);
    const position = (t.y[i] - base) / depth;
    const interior = Math.min(1, Math.max(0, (0.57 - radial) * 3.6), Math.max(0, (0.76 - position) * 3.0));
    const shade = Math.max(0, 1 - t.sky[i] / 0.56);
    t.scale[i] *= 1 - 0.86 * response * interior * shade;
  }
}
