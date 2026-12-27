// What a scanned rock or log is made of on disk, and where one stands.

export interface ScannedSheet {
  readonly name: string;
  /** Colour; normal in the thing's own axes (y up); hollows (red) with the moss the scan itself wore (green). */
  readonly colour: string;
  readonly normal: string;
  readonly more: string;
}

export interface ScannedLevel {
  readonly vertices: number;
  readonly corners: number;
  /** How far this level lies from the full scan (m): 95 of 100 places are nearer. */
  readonly off: number;
}

export interface ScannedAsset {
  readonly name: string;
  readonly sheet: ScannedSheet;
  readonly stuff: "stone" | "wood";
  /** How gladly moss takes to it, times the host's own. */
  readonly moss: number;
  /** How much of the fine grain that is laid on close by it takes; 1 where it is left out. */
  readonly grain?: number;
  /** How glassy its skin is, 0 (left out) .. 1. */
  readonly shine?: number;
  readonly mesh: string;
  /** Half the side of the cube its corners are counted in (m). */
  readonly size: number;
  /** `radius` round its middle, `top` over the ground line, `under` it, and `foot`, the radius where it meets the ground (m). */
  readonly bounds: { readonly radius: number; readonly top: number; readonly under: number; readonly foot: number };
  readonly levels: readonly ScannedLevel[];
  /** Its top by place, seen from above: `cells` squared over a square of side `2 * half`, `step` metres each, base64 bytes. */
  readonly top: { readonly half: number; readonly cells: number; readonly step: number; readonly values: string };
  readonly credit: string;
}

/** Numbers to a placed thing: [x, y, z, which, qx, qy, qz, qw, scale, seed, moss, bed]. */
export const SCANNED_STRIDE = 12;
