// A side-on half-width in each foot-to-tip band, averaged over the eight projections
// of a Cambium crown. Each photo has its own traced radius and crown-base ratios.
export function photoOutlineErr(grownBands, photo) {
  const half = photo.left.map((l, i) => (l + photo.right[i]) / 2);
  if (!grownBands || grownBands.length !== half.length || !grownBands.every(Number.isFinite)
    || !grownBands.some((width) => width > 0) || !(Math.max(...half) > 0)) {
    throw new Error(`Invalid silhouette bands for ${photo.name}`);
  }
  return half.reduce((sum, w, i) => sum + Math.abs(grownBands[i] - w), 0) / half.length / Math.max(...half);
}


export function grownOutline8Az(tree, bands) {
  const h = tree.size.height;
  const out = new Array(bands).fill(0);
  const views = 8;
  const sk = tree.skeleton;
  const cl = tree.clumps;
  const azWide = new Float64Array(views);
  for (let v = 0; v < views; v++) {
    const a = (v / views) * Math.PI;
    const cx = Math.cos(a);
    const cz = Math.sin(a);
    const left = new Float64Array(bands);
    const right = new Float64Array(bands);
    const tw = tree.cambium?.twigs;
    if (tw && tw.count > 0) {
      for (let i = 0; i < tw.count; i++) {
        const sc = tw.scale[i];
        const px = tw.x[i] + 0.42 * sc * tw.dx[i];
        const py = tw.y[i] + 0.42 * sc * tw.dy[i];
        const pz = tw.z[i] + 0.42 * sc * tw.dz[i];
        const across = px * cx + pz * cz;
        const r = Math.max(0.18, 0.34 * sc);
        const b0 = Math.max(0, Math.floor(((py - r * 0.85) / h) * bands));
        const b1 = Math.min(bands - 1, Math.floor(((py + r * 0.85) / h) * bands));
        for (let b = b0; b <= b1; b++) {
          if (-across + r > left[b]) left[b] = -across + r;
          if (across + r > right[b]) right[b] = across + r;
        }
      }
    } else {
      for (let i = 0; i < cl.count; i++) {
        const across = cl.x[i] * cx + cl.z[i] * cz;
        const r = cl.radius[i] * 0.85;
        const b0 = Math.max(0, Math.floor(((cl.y[i] - cl.radius[i] * 0.7) / h) * bands));
        const b1 = Math.min(bands - 1, Math.floor(((cl.y[i] + cl.radius[i] * 0.7) / h) * bands));
        for (let b = b0; b <= b1; b++) {
          if (-across + r > left[b]) left[b] = -across + r;
          if (across + r > right[b]) right[b] = across + r;
        }
      }
    }
    for (let i = 0; i < sk.count; i++) {
      const across = sk.x[i] * cx + sk.z[i] * cz;
      const b = Math.max(0, Math.min(bands - 1, Math.floor((sk.y[i] / h) * bands)));
      if (-across + sk.radius[i] > left[b]) left[b] = -across + sk.radius[i];
      if (across + sk.radius[i] > right[b]) right[b] = across + sk.radius[i];
    }
    let wMax = 0;
    for (let b = 0; b < bands; b++) {
      const hw = (left[b] + right[b]) / 2;
      out[b] += hw / h / views;
      if (hw > wMax) wMax = hw;
    }
    azWide[v] = wMax;
  }
  let minAz = Infinity;
  let maxAz = 0;
  for (let v = 0; v < views; v++) {
    if (azWide[v] < minAz) minAz = azWide[v];
    if (azWide[v] > maxAz) maxAz = azWide[v];
  }
  return { bands: out, azBalance: maxAz > 1e-4 ? minAz / maxAz : 1 };
}
