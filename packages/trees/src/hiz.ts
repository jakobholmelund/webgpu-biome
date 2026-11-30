// Hierarchical-Z (Hi-Z) occlusion pyramid math, layout, and CPU reference.
//
// Plain arithmetic, no three: the tests read it as it is.

/** Width and height of the internal Hi-Z pyramid's base level. */
export const HIZ_BASE_W = 256;
export const HIZ_BASE_H = 128;
/** 24-bit unsigned integer scale for conservative atomicMin/atomicMax depth storage. */
export const HIZ_MAX_UINT = 16_777_215;

/**
 * How trees occluded behind terrain or dense forest canopies are culled on the GPU:
 * - `off`: frustum + range only (all in-frustum trees within range are drawn);
 * - `canopy`: zero-setup GPU compute canopy occlusion (dense crowns splatted to Hi-Z);
 * - `depth`: external scene DepthTexture (`trees.setDepthTexture`) downsampled to Hi-Z.
 */
export type OcclusionMode = "off" | "canopy" | "depth";
export const OCCLUSION_MODES: readonly OcclusionMode[] = ["off", "canopy", "depth"];

export interface HiZLevel {
  width: number;
  height: number;
  offset: number;
}

export interface HiZLayout {
  levels: readonly HiZLevel[];
  total: number;
}

/** Offsets and dimensions of every mip level of a `baseW x baseH` Hi-Z pyramid packed into one Uint32 buffer. */
export function hizLayout(baseW = HIZ_BASE_W, baseH = HIZ_BASE_H): HiZLayout {
  const levels: HiZLevel[] = [];
  let w = Math.max(1, Math.floor(baseW));
  let h = Math.max(1, Math.floor(baseH));
  let offset = 0;
  while (true) {
    levels.push({ width: w, height: h, offset });
    offset += w * h;
    if (w === 1 && h === 1) break;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  return { levels, total: offset };
}

/**
 * Analytical NDC depth in `[0, 1]` for positive view-space depth `zc > 0`, matching Three.js r187 WebGPU
 * perspective projection (`reversed = true`: near = 1, far = 0; `reversed = false`: near = 0, far = 1).
 */
export function ndcDepth(zc: number, near: number, far: number, reversed: boolean): number {
  const z = Math.max(near, Math.min(far, zc));
  if (reversed) return (near * (far - z)) / (z * Math.max(1e-6, far - near));
  return (far * (z - near)) / (z * Math.max(1e-6, far - near));
}

/**
 * Monotonic reversed-Z depth metric in `[0, HIZ_MAX_UINT]` used for Hi-Z comparison and canopy occlusion:
 * 0 = clear sky at infinity, larger = closer to the camera.
 */
export function canopyDepthMetric(zc: number, near: number): number {
  const m = Math.min(1, Math.max(0, near / Math.max(zc, near)));
  return Math.min(HIZ_MAX_UINT, Math.max(0, Math.round(m * HIZ_MAX_UINT)));
}

/**
 * Downsample mip 0 through all coarser levels using conservative `min` (furthest occluder in reversed-Z).
 * When the previous level has an odd width or height, the last row/column also folds the trailing texel
 * (`2x + 2` / `2y + 2`) so a 1-texel gap on an odd boundary is never skipped.
 */
export function downsampleHiZCpu(buf: Uint32Array, layout: HiZLayout): void {
  for (let l = 1; l < layout.levels.length; l++) {
    const prev = layout.levels[l - 1];
    const cur = layout.levels[l];
    for (let y = 0; y < cur.height; y++) {
      const y0 = Math.min(prev.height - 1, y * 2);
      const y1 = Math.min(prev.height - 1, y * 2 + 1);
      const yExtra = (prev.height & 1) === 1 && y === cur.height - 1 ? Math.min(prev.height - 1, y * 2 + 2) : y1;
      for (let x = 0; x < cur.width; x++) {
        const x0 = Math.min(prev.width - 1, x * 2);
        const x1 = Math.min(prev.width - 1, x * 2 + 1);
        const xExtra = (prev.width & 1) === 1 && x === cur.width - 1 ? Math.min(prev.width - 1, x * 2 + 2) : x1;
        let m = HIZ_MAX_UINT;
        const ys = [y0, y1, yExtra];
        const xs = [x0, x1, xExtra];
        for (let j = 0; j < 3; j++) {
          for (let i = 0; i < 3; i++) {
            const v = buf[prev.offset + ys[j] * prev.width + xs[i]];
            if (v < m) m = v;
          }
        }
        buf[cur.offset + y * cur.width + x] = m;
      }
    }
  }
}

export interface HiZCamera {
  x: number;
  y: number;
  z: number;
  /** Unit camera basis vectors in world space. */
  right: [number, number, number];
  up: [number, number, number];
  forward: [number, number, number];
  near: number;
  tanHalfFovY: number;
  aspect: number;
}

/** Project a world-space sphere onto `[0, 1]^2` screen UV bounds and camera-space `zc`. */
export function projectSphereScreenBounds(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  cam: HiZCamera,
): { u0: number; v0: number; u1: number; v1: number; zc: number } | null {
  const dx = cx - cam.x;
  const dy = cy - cam.y;
  const dz = cz - cam.z;
  const zc = dx * cam.forward[0] + dy * cam.forward[1] + dz * cam.forward[2];
  if (zc + radius <= cam.near) return null;
  if (zc - radius <= cam.near) return { u0: 0, v0: 0, u1: 1, v1: 1, zc };
  const xc = dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2];
  const yc = dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2];
  const tanX = cam.tanHalfFovY * cam.aspect;
  const tanY = cam.tanHalfFovY;
  const uCenter = 0.5 + xc / (2 * zc * tanX);
  const vCenter = 0.5 - yc / (2 * zc * tanY);
  const halfU = radius / (2 * Math.max(cam.near, zc - radius) * tanX);
  const halfV = radius / (2 * Math.max(cam.near, zc - radius) * tanY);
  const u0 = Math.max(0, Math.min(1, uCenter - halfU));
  const u1 = Math.max(0, Math.min(1, uCenter + halfU));
  const v0 = Math.max(0, Math.min(1, vCenter - halfV));
  const v1 = Math.max(0, Math.min(1, vCenter + halfV));
  if (u1 <= 0 || u0 >= 1 || v1 <= 0 || v0 >= 1) return null;
  return { u0, v0, u1, v1, zc };
}

/**
 * Splat conservative opaque canopy cores into mip 0 of a Hi-Z buffer (CPU mirror of `hizCanopySplat`).
 */
export function splatCanopyHiZCpu(
  buf: Uint32Array,
  layout: HiZLayout,
  spheres: readonly { cx: number; cy: number; cz: number; radius: number }[],
  cam: HiZCamera,
): void {
  const base = layout.levels[0];
  buf.fill(0);
  for (const s of spheres) {
    const p = projectSphereScreenBounds(s.cx, s.cy, s.cz, s.radius, cam);
    if (!p || p.zc - s.radius <= cam.near) continue;
    const x0 = Math.max(0, Math.floor(p.u0 * base.width));
    const x1 = Math.min(base.width - 1, Math.floor(p.u1 * base.width));
    const y0 = Math.max(0, Math.floor(p.v0 * base.height));
    const y1 = Math.min(base.height - 1, Math.floor(p.v1 * base.height));
    if (x1 - x0 > 64 || y1 - y0 > 64) continue;
    // Conservative far side of the opaque core sphere.
    const zMetric = canopyDepthMetric(p.zc + s.radius, cam.near);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = base.offset + y * base.width + x;
        if (zMetric > buf[idx]) buf[idx] = zMetric;
      }
    }
  }
  downsampleHiZCpu(buf, layout);
}

/**
 * Test whether a tree's bounding sphere is wholly occluded behind the Hi-Z pyramid.
 */
export function isSphereOccludedHiZ(
  buf: Uint32Array,
  layout: HiZLayout,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  cam: HiZCamera,
): boolean {
  const p = projectSphereScreenBounds(cx, cy, cz, radius, cam);
  if (!p) return false;
  // Never cull a tree whose bounding sphere crosses the near plane.
  if (p.zc - radius <= cam.near * 1.5) return false;
  const base = layout.levels[0];
  const spanPx = Math.max((p.u1 - p.u0) * base.width, (p.v1 - p.v0) * base.height);
  const mip = Math.min(layout.levels.length - 1, Math.max(0, Math.ceil(Math.log2(Math.max(1, spanPx)))));
  const lv = layout.levels[mip];
  const x0 = Math.max(0, Math.min(lv.width - 1, Math.floor(p.u0 * lv.width)));
  const x1 = Math.max(0, Math.min(lv.width - 1, Math.floor(p.u1 * lv.width)));
  const y0 = Math.max(0, Math.min(lv.height - 1, Math.floor(p.v0 * lv.height)));
  const y1 = Math.max(0, Math.min(lv.height - 1, Math.floor(p.v1 * lv.height)));
  let occMin = HIZ_MAX_UINT;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const v = buf[lv.offset + y * lv.width + x];
      if (v < occMin) occMin = v;
    }
  }
  if (occMin === 0) return false;
  const treeNear = canopyDepthMetric(p.zc - radius, cam.near);
  return treeNear + 2 < occMin;
}
