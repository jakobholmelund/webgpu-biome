// Side masks in tree-height units. The crown window extends 0.8 heights to
// either side of the lower stem and 0.78 heights down from the apex. A fixed
// window preserves differences in spread. Never stretch the mask to fit it.
const height = 600, tileW = 192, tileH = 156;
const scales = [2, 3, 4, 6, 8, 12, 16].map(k => k * height / 320);

// Area resampling with a two-pixel blank border for thinning.
function normalize(mask, width, box) {
  const scale = height / box.height, w = Math.ceil(scale * box.width) + 4;
  const area = new Float32Array(w * (height + 4));
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    if (!mask[(box.y0 + y) * width + box.x0 + x]) continue;
    const l = x * scale, t = y * scale;
    for (let j = Math.floor(t); j < t + scale; j++) for (let i = Math.floor(l); i < l + scale; i++) {
      area[(j + 2) * w + i + 2] += (Math.min(i + 1, l + scale) - Math.max(i, l)) *
        (Math.min(j + 1, t + scale) - Math.max(j, t));
    }
  }
  return { a: Uint8Array.from(area, v => +(v >= 0.5)), w };
}

// Zhang-Suen thinning. Apply removals together so scan order cannot
// influence which side of a branch survives.
function centreline(a, w) {
  const line = a.slice(), remove = [];
  let changed;
  do {
    changed = false;
    for (let phase = 0; phase < 2; phase++) {
      for (let i = w + 1; i < line.length - w - 1; i++) {
        if (!line[i]) continue;
        const n = line[i-w], ne = line[i-w+1], e = line[i+1], se = line[i+w+1];
        const s = line[i+w], sw = line[i+w-1], l = line[i-1], nw = line[i-w-1];
        const neighbours = n + ne + e + se + s + sw + l + nw;
        if (neighbours < 2 || neighbours > 6) continue;
        if (phase ? (n*e*l || n*s*l) : (n*e*s || e*s*l)) continue;
        const turns = (!n&&ne) + (!ne&&e) + (!e&&se) + (!se&&s) +
          (!s&&sw) + (!sw&&l) + (!l&&nw) + (!nw&&n);
        if (turns === 1) remove.push(i);
      }
      changed ||= remove.length > 0;
      for (const i of remove) line[i] = 0;
      remove.length = 0;
    }
  } while (changed);
  return line;
}

function occupied(points, size) {
  const stride = Math.ceil(tileW / size) + 2;
  const seen = new Uint8Array(stride * (Math.ceil(tileH / size) + 2));
  let total = 0;
  for (let k = 0; k < 16; k++) {
    const dx = (k % 4) / 4, dy = Math.floor(k / 4) / 4;
    for (let i = 0; i < points.length; i += 2) {
      const cell = Math.floor(points[i] / size + dx) + stride * Math.floor(points[i+1] / size + dy);
      if (seen[cell] !== k + 1) { seen[cell] = k + 1; total++; }
    }
  }
  return total / 16;
}

function estimate(points) {
  const pixels = points.length / 2;
  if (pixels < 25) return { pixels, boxes: pixels ? occupied(points, scales[1]) : 0, slope: null };
  const counts = scales.map(size => occupied(points, size));
  let sx = 0, sy = 0, xx = 0, xy = 0;
  for (const [i, size] of scales.entries()) {
    const x = -Math.log(size), y = Math.log(counts[i]);
    sx += x; sy += y; xx += x*x; xy += x*y;
  }
  const n = scales.length;
  return { pixels, boxes: counts[1], slope: (n*xy - sx*sy) / (n*xx - sx*sx) };
}

// An apparent diameter test on the original mask. Crossings in projection
// can pass the test even when the branches themselves are thin.
function disk(w, radius) {
  const offsets = [];
  for (let j = -radius; j <= radius; j++) for (let i = -radius; i <= radius; i++) {
    if (i*i + j*j <= radius*radius) offsets.push(i + j*w);
  }
  return offsets;
}

export function normalizedRegions({ a, w }, centre) {
  const line = centreline(a, w);
  return [0, 2, 6].map(diameter => {
    const offsets = disk(w, diameter / 2);
    const cells = Array.from({ length: 15 }, () => []);
    for (let i = 2*w; i < (3*tileH + 2)*w; i++) {
      if (!line[i]) continue;
      const x = i % w - centre + 5*tileW/2, y = Math.floor(i / w) - 2;
      if (x < 0 || x >= 5*tileW || !offsets.every(d => a[i+d])) continue;
      cells[Math.floor(y/tileH)*5 + Math.floor(x/tileW)].push(x % tileW, y % tileH);
    }
    return { diameter, cells: cells.map(estimate) };
  });
}

// Use the widest run in a narrow band through the lower trunk as the
// centre when a manually reviewed mask anchor is unavailable.
export function regionalBranching(mask, width, box) {
  if (!box || box.clipped || box.height < 120 || box.width > 4 * box.height) return null;
  const m = normalize(mask, width, box);
  let centre, widest = 0;
  for (let y = 557; y < 560; y++) {
    let run = 0;
    for (let x = 0; x < m.w; x++) {
      run = m.a[y*m.w + x] ? run + 1 : 0;
      if (run > widest) { widest = run; centre = x - Math.floor(run/2); }
    }
  }
  return widest ? normalizedRegions(m, centre) : null;
}
