import type { LeafSet } from "../scans.ts";
import { Random } from "../random.ts";

/**
 * Group whole shoot photographs into a short, branching brush inside each
 * original UV rectangle. Retaining the foot, tip and sheet layout also keeps
 * existing cooked vertices valid. Work on the private resample, never the
 * source sheet shared with the other foliage renderers.
 */
export function clusterTufts(set: LeafSet, size: number, albedo: Uint8Array, normal: Uint8Array): void {
  const color = albedo.slice(), bump = normal.slice();
  const sx = size / set.size[0], sy = size / set.size[1];
  const random = new Random(3187);
  const hue = set.meanLinear.map(c => Math.pow(c, 1 / 2.2));
  const mean = (hue[0] + 2*hue[1] + hue[2]) * 0.25;
  const tint = hue.map(c => 0.40 + 0.60*c / Math.max(0.01, mean));
  for (const s of set.sprites) {
    const x0 = Math.max(0, Math.min(size, Math.ceil(s.x * sx - 0.5)));
    const x1 = Math.max(0, Math.min(size, Math.ceil((s.x + s.w) * sx - 0.5)));
    const y0 = Math.max(0, Math.min(size, Math.ceil(s.y * sy - 0.5)));
    const y1 = Math.max(0, Math.min(size, Math.ceil((s.y + s.h) * sy - 0.5)));
    const bx = s.x + s.base[0], by = s.y + s.base[1];
    const dx = s.tip[0] - s.base[0], dy = s.tip[1] - s.base[1];
    const len2 = dx * dx + dy * dy;
    // Distance up the supporting shoot, reach, rotation and light. Work
    // in source pixels so a non-square sheet does not skew the fan.
    const fan = [
      [0, 0.66, 0, 0.71],
      [0.46, 0.54, 0, 1.04],
      [0.38, 0.48, -0.33, 0.93], [0.39, 0.45, 0.34, 0.99],
      [0.23, 0.43, -0.44, 0.85], [0.21, 0.45, 0.42, 0.91],
      [0.19, 0.50, 0.04, 0.98],
    ];
    for (let k = 0; k < fan.length; k++) {
      const [from, length, angle, light] = fan[k];
      const theta = angle + (k < 2 ? 0 : random.range(-0.07, 0.07));
      const cos = Math.cos(theta), sin = Math.sin(theta);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * size + x) * 4;
          if (k === 0) {
            albedo[i + 3] = 0;
            normal[i] = normal[i + 1] = 128;
            normal[i + 2] = 255;
          }
          const u = ((x + 0.5) / sx - bx - from * dx) / length;
          const v = ((y + 0.5) / sy - by - from * dy) / length;
          const px = Math.floor((bx + cos * u + sin * v) * sx);
          const py = Math.floor((by - sin * u + cos * v) * sy);
          if (px < x0 || px >= x1 || py < y0 || py >= y1) continue;
          const j = (py * size + px) * 4;
          // Taper lateral sprays before the UV seam of a narrow scan.
          const edge = Math.min(x - x0, x1 - 1 - x);
          const a = color[j + 3] / 255 * Math.min(1, edge / 4);
          if (!a) continue;
          // Keep the bark in shade under the outer needles.
          const wood = Math.max(0, Math.min(1, (color[j] - color[j + 1]) / 30));
          // The inner needles sit below successive flushes. Blend toward
          // the sheet's measured hue, retaining variation between needles.
          const t = len2 > 0 ? (((px + 0.5) / sx - bx) * dx + ((py + 0.5) / sy - by) * dy) / len2 : 0;
          const gain = light * (0.57 + 0.60 * t) * (1 - 0.48 * wood);
          const gray = (color[j] + 2 * color[j + 1] + color[j + 2]) * 0.25;
          const alpha = a + (1 - a) * albedo[i + 3] / 255;
          const weight = a / alpha;
          const nx = bump[j] - 128, ny = bump[j + 1] - 128;
          for (let c = 0; c < 3; c++) {
            const n = c === 0 ? 128 + nx * cos - ny * sin : c === 1 ? 128 + nx * sin + ny * cos : bump[j + 2];
            albedo[i + c] = Math.min(255, Math.round((1 - weight) * albedo[i + c] + weight * (0.48 * color[j + c] + 0.52 * gray * tint[c]) * gain));
            normal[i + c] = Math.max(0, Math.min(255, Math.round((1 - weight) * normal[i + c] + weight * n)));
          }
          albedo[i + 3] = Math.round(255 * alpha);
        }
      }
    }
  }
}
