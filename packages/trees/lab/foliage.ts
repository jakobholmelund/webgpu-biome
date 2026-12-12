/** Fraction of a crown's horizontal envelope filled with shoots. Interpolate
 * across holes by taking the lesser peak width above and below a row. This
 * keeps naturally tapered ends and charges for completely empty rows too.
 * 'bridge' is the weakest rolling tenth of the envelope inside the crown. */
export function crownCoverage(mask: Uint8Array, width: number) {
  const height = mask.length / width;
  const spans = new Float64Array(height), hits = new Float64Array(height);
  let top = height, bottom = -1, pixels = 0;
  for (let y = 0; y < height; y++) {
    const row = mask.subarray(y * width, (y + 1) * width);
    const x = row.indexOf(1);
    if (x === -1) continue;
    top = Math.min(top, y);
    bottom = y;
    spans[y] = row.lastIndexOf(1) - x + 1;
    for (let j = x; j < x + spans[y]; j++) hits[y] += row[j];
    pixels += hits[y];
  }
  if (!pixels) return { cover:0, bridge:0, pixels:0 };
  const envelope = new Float64Array(height);
  let peak = 0;
  for (let y = top; y <= bottom; y++) envelope[y] = peak = Math.max(peak, spans[y]);
  let area = 0, reverse = 0;
  for (let y = bottom; y >= top; y--) {
    reverse = Math.max(reverse, spans[y]);
    area += envelope[y] = Math.min(envelope[y], reverse);
  }
  const window = Math.max(1, Math.round((bottom - top + 1) / 10));
  let bridge = 1, occupied = 0, capacity = 0;
  for (let y = top; y <= bottom; y++) {
    occupied += hits[y];
    capacity += envelope[y];
    if (y >= top + window) {
      occupied -= hits[y-window];
      capacity -= envelope[y-window];
    }
    if (y >= top + window - 1 && capacity >= 0.3 * peak * window) {
      bridge = Math.min(bridge, occupied / capacity);
    }
  }
  return { cover:pixels / area, bridge, pixels };
}

/** Measure a foliage-only render cleared to a solid colour. */
export function foliageMask(image: ImageData) {
  const { width, height, data } = image;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const p = 4*i;
    if (Math.max(Math.abs(data[p]-data[0]),Math.abs(data[p+1]-data[1]),Math.abs(data[p+2]-data[2])) >= 48) {
      if (i < width || i >= mask.length-width || i%width === 0 || i%width === width-1) return null;
      mask[i] = 1;
    }
  }
  const result = crownCoverage(mask,width);
  return result.pixels ? result : null;
}

/**
 * Read the gallery's magenta-backed foliage pass before image compression.
 * An underside view can have foliage in every corner. Its brightness is
 * meaningful even when the crown outline is clipped by the camera.
 */
export function foliageProfile({width, height, data}: ImageData) {
  const bins = new Uint32Array(256);
  const rows = new Uint32Array(height);
  let top = height, bottom = -1, pixels = 0, dark = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (data[i] > 180 && data[i+1] < 70 && data[i+2] > 180) continue;
      const luma = Math.round(.2126 * data[i] + .7152 * data[i+1] + .0722 * data[i+2]);
      bins[luma]++;
      if (luma < 32) dark++;
      pixels++;
      rows[y]++;
    }
    if (rows[y]) {
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (!pixels) return null;
  let subtotal = 0;
  const median = bins.findIndex(n => (subtotal += n) >= pixels / 2);

  // Compare short and long vertical averages of occupied row widths.
  // Skip the taper at the top and bottom. Only compare banding on full
  // silhouettes, using the same camera and resolution for both trees.
  const depth = bottom - top + 1;
  const prefix = new Float64Array(height + 1);
  for (let y = 0; y < height; y++) prefix[y+1] = prefix[y] + rows[y];
  function mean(y: number, fraction: number) {
    const r = Math.max(1, Math.round(fraction * depth));
    return (prefix[Math.min(height, y+r+1)] - prefix[Math.max(0, y-r)]) / (2*r+1);
  }
  let error = 0, area = 0;
  for (let y = top + Math.ceil(.09 * depth); y <= bottom - .09 * depth; y++) {
    const coarse = mean(y, .08);
    error += Math.abs(mean(y, .013) - coarse);
    area += coarse;
  }
  return {median, dark:dark/pixels, banding:area ? error/area : null};
}
