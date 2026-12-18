// What the grass grows on, as two things it can ask at any place: how high
// the ground is there, and which species grows there (and how far that
// species' ground goes on before something else starts).
//
// Each is a source: an object the shaders sample. The two made here read
// plain grids. A host with its own terrain (a noise function, its own
// distance fields) writes a source of its own with the same `sample`.

import * as THREE from "three/webgpu";
import { releaseOnUpload } from "./release.ts";
import { MAX_SPECIES } from "./species.ts";
import { abs, clamp, cos, dot, float, floor, fract, int, max, min, mix, normalize, sin, smoothstep, sqrt, step, length, storage, texture, uniform, vec2, vec3 } from "three/tsl";

type Vec2 = THREE.Node<"vec2">;
type Float = THREE.Node<"float">;
type Vec3 = THREE.Node<"vec3">;

/** A map's number for ground where nothing grows. */
export const NO_GRASS = 255;

/** The ground's height (m) and its normal at a place. Sampled in the compute passes, in vertex shaders and in the canopy's fragment shader. */
export interface HeightSource {
  sample(xz: Vec2): { height: Float; normal: Vec3 };
  /** Optional CPU-side height query (m) for close-ground framing when `lookAt.y` is omitted. */
  heightAt?(x: number, z: number): number;
  dispose(): void;
}

/**
 * The species at a place (its row in the table, or `NO_GRASS`) and the
 * metres from there to the nearest ground of another species. Sampled in
 * the compute pass and, for the ground's colour, in a fragment shader.
 */
export interface MapSource {
  /** The optional runner-up species lets a narrow cut line blend both heights and colours. */
  sample(xz: Vec2): {
    species: Float;
    edge: Float;
    neighbour?: Float;
    /** Optional continuous stand density in `[0, 1]` (defaults to `1` when omitted) for smooth bare-ground transitions. */
    density?: Float;
    /** Optional continuous blade vigor/height factor in `[0, 1]` (defaults to `1` when omitted). */
    vigor?: Float;
  };
  /**
   * The ground the map covers (m), if it says: the grass keeps a picture of
   * how tall it stands over that ground, for its shadows. Without it nothing
   * shades anything.
   */
  bounds?: { x0: number; z0: number; x1: number; z1: number };
  /**
   * The furthest `edge` is ever told (m), if the map has such a limit: a map of cells knows how far off
   * a border is only up to a cell or two, and says that much for everywhere deeper in.
   */
  edgeReach?: number;
  dispose(): void;
}

/** Heights (m) on a square grid: `nx` by `nz` posts `cell` metres apart, the first at (`x0`, `z0`), rows along x. */
export interface HeightGrid {
  heights: Float32Array;
  nx: number;
  nz: number;
  x0: number;
  z0: number;
  cell: number;
}

/** The height of a grid at a place, as the shaders have it (for the host's own use: a camera that walks the ground). */
export function heightAt(g: HeightGrid, x: number, z: number): number {
  const fx = Math.min(g.nx - 1.001, Math.max(0, (x - g.x0) / g.cell));
  const fz = Math.min(g.nz - 1.001, Math.max(0, (z - g.z0) / g.cell));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const h = g.heights;
  const a = h[j * g.nx + i];
  const b = h[j * g.nx + i + 1];
  const c = h[(j + 1) * g.nx + i];
  const d = h[(j + 1) * g.nx + i + 1];
  return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
}

/** A height source from a grid of heights, that can be pointed at another grid (`set`). */
export interface HeightGridSource extends HeightSource {
  /**
   * Put another grid in its place (the next hole's ground), the same shaders reading it: its posts go into the
   * same buffer, and where it lies and how fine it is into uniforms. It may have no more posts than the buffer
   * has room for: the first grid's, or `room` if given. For `Grass.moved`.
   */
  set(g: HeightGrid): void;
}

/** A grid's posts as the shaders read them: each its height and its normal (worked out here), four numbers a post. */
function gridPosts(g: HeightGrid, out: Float32Array): void {
  const { nx, nz, cell } = g;
  if (g.heights.length !== nx * nz) throw new Error(`heights holds ${g.heights.length} numbers, not ${nx} x ${nz}`);
  const at = (i: number, j: number) => g.heights[Math.min(nz - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * cell);
      const dz = (at(i, j + 1) - at(i, j - 1)) / (2 * cell);
      const len = Math.hypot(dx, 1, dz);
      out.set([at(i, j), -dx / len, 1 / len, -dz / len], (j * nx + i) * 4);
    }
  }
}

/**
 * A height source from a grid of heights. The normals are worked out here. `room`: the most posts a grid given
 * it later (`set`) may have, if more than this one's.
 */
export function heightGrid(g: HeightGrid, room?: number): HeightGridSource {
  if (g.heights.length !== g.nx * g.nz) throw new Error(`heights holds ${g.heights.length} numbers, not ${g.nx} x ${g.nz}`);
  const posts = Math.max(g.nx * g.nz, Math.floor(room ?? 0));
  const data = new Float32Array(posts * 4);
  const attr = new THREE.StorageBufferAttribute(data, 4);
  const store = storage(attr, "vec4", posts).toReadOnly();
  let grid = g;
  /** x0, z0, cell; the last post's place in x and z, less a little (nx - 1.001, nz - 1.001). */
  const uAt = uniform(new THREE.Vector3());
  const uLast = uniform(new THREE.Vector2());
  /** nx, and the last post's row and column (nx - 1, nz - 1). */
  const uCount = uniform(new THREE.Vector3());
  const set = (next: HeightGrid) => {
    if (next.nx * next.nz > posts) throw new Error(`heightGrid: ${next.nx} x ${next.nz} posts, and room for ${posts} (give heightGrid a larger room)`);
    gridPosts(next, data);
    grid = next;
    uAt.value.set(next.x0, next.z0, next.cell);
    uLast.value.set(next.nx - 1.001, next.nz - 1.001);
    uCount.value.set(next.nx, next.nx - 1, next.nz - 1);
    attr.needsUpdate = true;
  };
  set(g);
  return {
    sample(xz) {
      const p = clamp(xz.sub(vec2(uAt.x, uAt.y)).div(uAt.z), vec2(0), uLast);
      const pi = floor(p);
      const pf = fract(p);
      const i0 = int(pi.x);
      const j0 = int(pi.y);
      const i1 = int(min(pi.x.add(1), uCount.y));
      const j1 = int(min(pi.y.add(1), uCount.z));
      const nx = int(uCount.x);
      const a = store.element(j0.mul(nx).add(i0));
      const b = store.element(j0.mul(nx).add(i1));
      const c = store.element(j1.mul(nx).add(i0));
      const d = store.element(j1.mul(nx).add(i1));
      const height = mix(mix(a.x, b.x, pf.x), mix(c.x, d.x, pf.x), pf.y);
      const n = mix(mix(vec3(a.y, a.z, a.w), vec3(b.y, b.z, b.w), pf.x), mix(vec3(c.y, c.z, c.w), vec3(d.y, d.z, d.w), pf.x), pf.y);
      return { height, normal: normalize(n) };
    },
    heightAt(x, z) {
      return heightAt(grid, x, z);
    },
    set,
    dispose() {
      attr.dispose();
    },
  };
}

/** A species number to a cell: `nx` by `nz` cells of `cell` metres, the first cell's corner at (`x0`, `z0`), rows along x. */
export interface GrassMap {
  ids: Uint8Array;
  /** Optional continuous source of the same species IDs in world metres.
   * Used only at boundaries when building or moving the map. Calling
   * set(ids) paints from the replacement grid alone. */
  surfaceAt?: (x: number, z: number) => number;
  nx: number;
  nz: number;
  x0: number;
  z0: number;
  cell: number;
}

/** A map's cells are blurred over about this many of them to either side, which is what rounds its steps into a line. */
const SMOOTH_CELLS = 1.5;

export interface SpeciesMapSource extends MapSource {
  /** Replace the map's species numbers (the same size of map), as after painting on it. */
  set(ids: Uint8Array): void;
  /**
   * Put another map in its place (the next hole's), the same shaders reading it: its cells may be more or fewer,
   * and lie elsewhere, but must be as wide (`cell`) as the first map's. Its numbers from `rows` up are ground
   * where nothing grows, as the first map's are. `bounds` then says where it lies. For `Grass.moved`.
   */
  moveTo(m: GrassMap): void;
}

/**
 * A map source from a grid of species numbers. It keeps a channel to each species' row the map may hold
 * and one for ground where nothing grows, four to a layer of one array texture: `rows` says how many rows
 * that is (the highest number in the grid and one, if not said). A number from `rows` up is ground where
 * nothing grows, and so it stays if it is painted in later: a map that will be painted with more species
 * says so. However many rows, it is one texture to a shader that asks it (a stage may have sixteen in all,
 * and a host's ground shader that asks `groundShade` has its own to look up too).
 *
 * A grid's borders are steps a cell wide. So the grid is not looked up as
 * it is: each species' cells are spread into a smooth field of how much of
 * the ground about a place is that species', and a place belongs to
 * whichever species has most of it. Where two have as much as each other is
 * the border, which is then a clean line that cuts the grid's corners, the
 * same from any distance; and how far ahead the leader is says how far off
 * the border is. Features narrower than three or four cells are smoothed
 * away with the steps.
 */
export function speciesMap(m: GrassMap, rows?: number): SpeciesMapSource {
  const { cell } = m;
  let highest = -1;
  for (let k = 0; k < m.nx * m.nz; k++) if (m.ids[k] < MAX_SPECIES && m.ids[k] > highest) highest = m.ids[k];
  const kept = Math.min(MAX_SPECIES, Math.max(1, rows ?? highest + 1));
  /** Channels: one to each species' row, and one for ground where nothing grows. */
  const CHANNELS = kept + 1;
  const LAYERS = Math.ceil(CHANNELS / 4);
  // (One texture of `LAYERS` layers, not a texture to a layer: every layer is then one binding.)
  let nx = 0;
  let nz = 0;
  let n = 0;
  let fields: THREE.DataArrayTexture | null = null;
  /**
   * The one node of the fields that every lookup samples (three's `referenceNode`), so another map's texture is put
   * in all their places at once (`moveTo`), and lookups made by materials since disposed are not kept.
   */
  let base: THREE.TextureNode | null = null;
  /** The map's first corner (x0, z0) and its size in cells (nx, nz). */
  const uAt = uniform(new THREE.Vector4());
  const bounds = { x0: 0, z0: 0, x1: 0, z1: 0 };
  const makeFields = (mx: number, mz: number) => {
    nx = mx;
    nz = mz;
    n = nx * nz;
    const tex = new THREE.DataArrayTexture(new Uint8Array(n * 4 * LAYERS), nx, nz, LAYERS);
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.NoColorSpace;
    tex.generateMipmaps = false;
    // (The card's pixels are not the processor's to keep: let go of once there, and made again by the next `set`.)
    releaseOnUpload(tex);
    fields?.dispose();
    fields = tex;
    if (base) base.value = tex;
    else base = texture(tex);
  };
  /** Three passes of a box three cells wide: near enough a bell 1.4 cells to either side. */
  const smooth = (field: Float32Array) => {
    const other = new Float32Array(n);
    let from: Float32Array = field;
    let to: Float32Array = other;
    for (let pass = 0; pass < 3; pass++) {
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const k = j * nx + i;
          to[k] = (from[j * nx + Math.max(0, i - 1)] + from[k] + from[j * nx + Math.min(nx - 1, i + 1)]) / 3;
        }
      }
      [from, to] = [to, from];
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const k = j * nx + i;
          to[k] = (from[Math.max(0, j - 1) * nx + i] + from[k] + from[Math.min(nz - 1, j + 1) * nx + i]) / 3;
        }
      }
      [from, to] = [to, from];
    }
    return from;
  };
  const set = (ids: Uint8Array, surfaceAt?: GrassMap["surfaceAt"]) => {
    if (ids.length !== n) throw new Error(`ids holds ${ids.length} numbers, not ${nx} x ${nz}`);
    // Use fractional coverage before the normal blur. A curved cut can
    // pass between cell centres for many rows. Sampling only cells along
    // the boundary keeps the same texture size and per-frame work.
    const edges: { index: number; shares: Float32Array }[] = [];
    if (surfaceAt) {
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const index = j * nx + i;
        const id = ids[index];
        if ((i === 0 || ids[index - 1] === id) && (i === nx - 1 || ids[index + 1] === id) &&
            (j === 0 || ids[index - nx] === id) && (j === nz - 1 || ids[index + nx] === id)) continue;
        const shares = new Float32Array(CHANNELS);
        for (let v = 0; v < 4; v++) for (let u = 0; u < 4; u++) {
          const x = bounds.x0 + (i + (u + 0.5) / 4) * cell;
          const z = bounds.z0 + (j + (v + 0.5) / 4) * cell;
          const raw = surfaceAt(x, z);
          const ch = Number.isFinite(raw) && raw >= 0 ? Math.min(kept, Math.floor(raw)) : kept;
          shares[ch] += 1 / 16;
        }
        edges.push({ index, shares });
      }
    }
    const image = fields!.image as { data: Uint8Array };
    if (image.data.length === 0) image.data = new Uint8Array(n * 4 * LAYERS);
    const pixels = image.data;
    const data = Array.from({ length: LAYERS }, (_, l) => pixels.subarray(l * n * 4, (l + 1) * n * 4));
    for (let c = 0; c < CHANNELS; c++) {
      const out = data[c >> 2];
      const at = c & 3;
      // (A species the map has none of costs nothing to smooth.)
      let any = false;
      const field = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        if ((ids[k] < CHANNELS - 1 ? ids[k] : CHANNELS - 1) === c) {
          field[k] = 1;
          any = true;
        }
      }
      for (const { index, shares } of edges) {
        field[index] = shares[c];
        if (shares[c]) any = true;
      }
      const share = any ? smooth(field) : field;
      for (let k = 0; k < n; k++) out[k * 4 + at] = Math.round(share[k] * 255);
    }
    fields!.needsUpdate = true;
  };
  const moveTo = (next: GrassMap) => {
    if (next.cell !== cell) throw new Error(`speciesMap.moveTo: cells of ${next.cell} m, and the map's are ${cell} m`);
    if (next.ids.length !== next.nx * next.nz) throw new Error(`ids holds ${next.ids.length} numbers, not ${next.nx} x ${next.nz}`);
    if (!fields || next.nx !== nx || next.nz !== nz) makeFields(next.nx, next.nz);
    uAt.value.set(next.x0, next.z0, next.nx, next.nz);
    Object.assign(bounds, { x0: next.x0, z0: next.z0, x1: next.x0 + next.nx * cell, z1: next.z0 + next.nz * cell });
    set(next.ids, next.surfaceAt);
  };
  moveTo(m);
  return {
    set,
    moveTo,
    get bounds() {
      return { ...bounds };
    },
    edgeReach: 1.25 * SMOOTH_CELLS * cell,
    sample(xz) {
      const t = xz.sub(vec2(uAt.x, uAt.y)).div(cell);
      // (Across a border the lead grows about as the distance over the blur's width does.)
      const uv = t.div(vec2(uAt.z, uAt.w));
      const taken = Array.from({ length: LAYERS }, (_, l) => texture(base!, uv).depth(int(l)).level(float(0)) as unknown as THREE.Node<"vec4">);
      return leaderOf(taken, uv, Array.from({ length: CHANNELS }, (_, k) => (k < CHANNELS - 1 ? k : NO_GRASS)), 1.25 * SMOOTH_CELLS * cell);
    },
    dispose() {
      fields?.dispose();
    },
  };
}

/**
 * Which of several fields leads at a place, and by how much. `taken` is the fields looked up at the place
 * (at `uv`, which says only whether the place is on the map), four to a lookup. Each channel of each is one
 * surface's field: how much of the ground about a place is that surface's (or how far inside it the
 * place is: any measure that is highest for the surface the place belongs to, on one scale for all).
 * `species[k]` is the species (or `NO_GRASS`) of channel `k`, counted r, g, b, a through the textures
 * in turn. The border between two surfaces is where their fields are level, and `edgePerLead` is the
 * metres to it for a lead of 1 over the next.
 */
const leaderOf = (taken: readonly THREE.Node<"vec4">[], uv: Vec2, species: readonly number[], edgePerLead: number | Float): { species: Float; edge: Float; neighbour: Float } => {
  const channel = (k: number) => [taken[k >> 2].r, taken[k >> 2].g, taken[k >> 2].b, taken[k >> 2].a][k & 3];
  // (Two surfaces may be one species: a species' share is its surfaces' most. The line between two surfaces of one
  // species is no edge, or every place along it is told it stands on one, and loses what grows only off edges.)
  const kinds = [...new Set(species)];
  const shares = kinds.map((sp) => species.map((s, k) => (s === sp ? k : -1)).filter((k) => k >= 0).map(channel).reduce((a, b) => max(a, b)));
  // The species with most of the ground here, and how far ahead of the next it is.
  let most = shares[0];
  let next = float(-1e6) as typeof most;
  let which = float(kinds[0]) as typeof most;
  let second = float(NO_GRASS) as typeof most;
  for (let k = 1; k < shares.length; k++) {
    const leads = step(most, shares[k]);
    second = mix(mix(second, float(kinds[k]), step(next, shares[k])), which, leads);
    next = mix(max(next, shares[k]), most, leads);
    which = mix(which, float(kinds[k]), leads);
    most = max(most, shares[k]);
  }
  const inside = step(float(0), uv.x).mul(step(float(0), uv.y)).mul(step(uv.x, float(1))).mul(step(uv.y, float(1)));
  return { species: mix(float(NO_GRASS), which, inside), edge: most.sub(next).mul(edgePerLead), neighbour: second };
};

/** A host's own fields, one to a surface, as textures over a rectangle of ground. */
export interface FieldMap {
  /** The textures, each with up to four surfaces' fields in its channels. Looked up with whatever filter they are set to. */
  fields: readonly THREE.Texture[];
  /** The species' row (or `NO_GRASS`) for each channel, r, g, b, a through the textures in turn. Two surfaces may be one species. */
  species: readonly number[];
  /** The ground the textures cover (m): their first corner, and how far they go in x and in z. */
  x0: number;
  z0: number;
  width: number;
  depth: number;
  /** Metres to the border for a lead of 1 between the leading field and the next. */
  edgePerLead: number;
}

/** A map source from a host's own fields, that can be pointed at another hole's (`set`). */
export interface FieldMapSource extends MapSource {
  /**
   * Put another hole's fields in place of these, the same shaders reading them: as many textures, with the same
   * species to the same channels (each texture of the same kind as the one it replaces: its format, its type,
   * its filter), and where they lie and the metres per lead, which may change. `bounds` then says where they
   * lie. For `Grass.moved`.
   */
  set(m: FieldMap): void;
}

/**
 * A map source from a host's own fields: a course that already keeps a field for each of its surfaces
 * (how much of the ground about a place is green, fairway, rough, sand) has its map already. The place
 * belongs to the surface whose field is highest there.
 */
export function fieldMap(m: FieldMap): FieldMapSource {
  if (m.species.length === 0 || m.species.length > m.fields.length * 4) throw new Error(`${m.species.length} species for ${m.fields.length} textures of four channels`);
  const species = [...m.species];
  let fields = [...m.fields];
  /** One node to each texture, that every lookup samples: another hole's texture is put in all their places at once. */
  const bases = fields.map((tex) => texture(tex));
  /** x0, z0, width, depth; and the metres to the border for a lead of 1. */
  const uAt = uniform(new THREE.Vector4());
  const uPerLead = uniform(0);
  const bounds = { x0: 0, z0: 0, x1: 0, z1: 0 };
  const set = (next: FieldMap) => {
    if (next.fields.length !== fields.length) throw new Error(`fieldMap.set: ${next.fields.length} textures, and the map has ${fields.length}`);
    if (next.species.length !== species.length || next.species.some((s, k) => s !== species[k])) throw new Error(`fieldMap.set: species ${next.species.join(",")}, and the map has ${species.join(",")}`);
    fields = [...next.fields];
    fields.forEach((tex, i) => {
      bases[i].value = tex;
    });
    uAt.value.set(next.x0, next.z0, next.width, next.depth);
    uPerLead.value = next.edgePerLead;
    Object.assign(bounds, { x0: next.x0, z0: next.z0, x1: next.x0 + next.width, z1: next.z0 + next.depth });
  };
  set(m);
  return {
    get bounds() {
      return { ...bounds };
    },
    sample(xz) {
      const uv = xz.sub(vec2(uAt.x, uAt.y)).div(vec2(uAt.z, uAt.w));
      const taken = bases.map((b) => texture(b, uv).level(float(0)) as unknown as THREE.Node<"vec4">);
      return leaderOf(taken, uv, species, uPerLead);
    },
    set,
    dispose() {},
  };
}

/**
 * How the mower left the grass at a place: the way its leaves were laid
 * over, as a vector along the ground (x, z), its length how fully (0 where
 * nothing was mown, 1 in the middle of a pass). Sampled in the compute pass
 * and, for the ground's colour, in a fragment shader.
 */
export interface MowSource {
  /** The optional row lets adjoining species have independent passes. */
  sample(xz: Vec2, row?: THREE.Node<"int">): Vec2;
  /** Change this key when the mower path changes, or call Grass.mapChanged(). */
  cacheKey?(): string;
  /** Course Scale pass. end is the optional distance in metres to a turnaround. */
  course?(xz: Vec2, row: THREE.Node<"int">, elevation: Float, end?: Float): Vec3;
  /** Ground Truth lay (xy) and roller / wheel pressure (z, 0..1). */
  groom?(xz: Vec2, row: THREE.Node<"int">, elevation: Float): Vec3;
}

export const MOW_PATTERNS = ["stripes", "diamond", "checkerboard", "concentric"] as const;
export type MowPattern = typeof MOW_PATTERNS[number];

export interface MowStripes extends MowSource {
  /** A pass's width (m): the mower's. */
  width: number;
  /** The way the first pass was driven, in degrees from +z towards +x. Each pass beside it is driven back the other way. */
  heading: number;
  /** A place on the line between two passes. */
  x: number;
  z: number;
}

export interface CourseMower extends MowStripes {
  pattern: MowPattern;
  previousPattern: MowPattern;
  previousHeading: number;
  course: NonNullable<MowSource["course"]>;
}

/**
 * Straight passes side by side, there and back: a fairway mown up and down.
 * The lay turns over across a hand's width where two passes meet. See the lab
 * for a cleanup pass and a second cut across the first.
 */
export function mowStripes(init: Partial<Pick<CourseMower, "width" | "heading" | "x" | "z" | "pattern" | "previousPattern" | "previousHeading">> = {}): CourseMower {
  const pattern = { width: init.width ?? 2.5, heading: init.heading ?? 0, x: init.x ?? 0, z: init.z ?? 0 };
  /** x, z, width, heading (radians). */
  const u = uniform(new THREE.Vector4());
  const put = () => u.value.set(pattern.x, pattern.z, Math.max(0.05, pattern.width), (pattern.heading * Math.PI) / 180);
  put();
  const code = (p: MowPattern) => Math.max(0, MOW_PATTERNS.indexOf(p));
  const style = uniform(new THREE.Vector3(code(init.pattern ?? "stripes"), code(init.previousPattern ?? "stripes"),
    (init.previousHeading ?? pattern.heading + 90) * Math.PI / 180));
  const source: MowSource = {
    cacheKey: () => [...u.value.toArray(), ...style.value.toArray()].join(","),
    course(xz, _row, elevation, end = float(100)) {
      const rel = xz.sub(u.xy);
      const alternating = (v: Float) => smoothstep(float(-0.14), float(0.14), cos(v.mul(Math.PI))).mul(2).sub(1);
      const pass = (kind: Float, angle: Float) => {
        const heading = angle.add(kind.equal(1).select(float(Math.PI / 4), float(0)));
        const axis = vec2(sin(heading), cos(heading)), side = vec2(axis.y, axis.x.negate());
        const radial = length(rel);
        const circle = kind.equal(3);
        const lane = circle.select(radial, dot(rel, side).sub(sin(elevation.mul(0.52)).mul(0.12))).div(u.z);
        const run = dot(rel, axis).div(u.z);
        const direction = circle.select(vec2(rel.y, rel.x.negate()).div(max(radial, float(0.01))), axis);
        const cross = kind.equal(1).or(kind.equal(2)).select(float(0.82), float(0));
        const grain = direction.mul(alternating(lane)).add(side.mul(alternating(run)).mul(cross));
        return { grain: grain.div(sqrt(float(1).add(cross.mul(cross)))), lane, run, side, cross };
      };
      const p = pass(style.x, u.w);
      const old = pass(style.y, style.z);
      // Across a double cut the older pass leaves a shallower crease.
      const tracks = (lane: Float) => {
        const across = abs(fract(lane).sub(0.5));
        const seam = float(1).sub(smoothstep(float(0.006), float(0.048), across));
        const wheel = float(1).sub(smoothstep(float(0.008), float(0.039), abs(across.sub(0.118))));
        return seam.mul(0.55).add(wheel.mul(0.42));
      };
      // Adjacent outbound and return lanes share a semicircular turn.
      const across = fract(p.lane.mul(0.5).add(0.25)).mul(2).sub(1);
      const depth = end.div(u.z);
      const arc = length(vec2(across, max(float(0), float(0.64).sub(depth))));
      const turn = float(1).sub(smoothstep(float(0.03), float(0.13), abs(arc.sub(0.5))))
        .mul(float(1).sub(smoothstep(float(0.52), float(0.72), depth))).mul(style.x.equal(3).select(0, 1));
      // A crosscut lays the grain lower where both rollers ran against it.
      const check = alternating(p.lane).mul(alternating(p.run)).mul(0.5).add(0.5);
      const overlap = check.mul(p.cross).mul(0.79);
      const pressure = min(float(1), max(turn.mul(0.85), max(tracks(p.lane), tracks(p.run).mul(p.cross))).add(overlap));
      const brushed = mix(p.grain, old.grain, float(0.14));
      return vec3(mix(brushed, p.side, turn.mul(0.48)).mul(float(1).sub(pressure.mul(0.32))), pressure);
    },
    groom(xz, _row, elevation) {
      const along = vec2(sin(u.w), cos(u.w)), right = vec2(along.y, along.x.negate());
      const rel = xz.sub(u.xy);
      const run = dot(rel, along);
      const curve = run.mul(0.132);
      // Bend long passes with the relief. Keep wheel marks in world space.
      const bend = sin(curve).mul(0.47).add(sin(elevation.mul(0.85)).mul(0.49));
      const lane = dot(rel, right).sub(bend).div(u.z);
      const phase = lane.add(sin(run.mul(1.17).add(lane.mul(0.91))).mul(0.009));
      const edge = abs(fract(phase).sub(0.5));
      const seam = float(1).sub(smoothstep(float(0.008), float(0.069), edge));
      const wheel = float(1).sub(smoothstep(float(0.014), float(0.053), abs(edge.sub(0.119))));
      const pressure = seam.mul(0.52).add(wheel.mul(0.32));
      const turn = cos(curve).mul(0.062).add(sin(run.mul(0.71).add(lane)).mul(0.026));
      const way = normalize(along.add(right.mul(turn)));
      const sign = smoothstep(float(0.46), float(0.54), abs(fract(phase.mul(0.5)).sub(0.5)).mul(2)).mul(2).sub(1);
      return vec3(way.mul(sign).mul(float(1).sub(pressure.mul(0.36))), pressure);
    },
    sample(xz) {
      const along = vec2(sin(u.w), cos(u.w));
      const across = dot(xz.sub(vec2(u.x, u.y)), vec2(along.y, along.x.negate())).div(u.z);
      // (+1 down one pass, -1 back up the next, turning over between them.)
      const there = smoothstep(float(0.46), float(0.54), abs(fract(across.mul(0.5)).sub(0.5)).mul(2)).mul(2).sub(1);
      return along.mul(there);
    },
  };
  const settable = (key: keyof typeof pattern) => ({
    get: () => pattern[key],
    set: (v: number) => {
      if (key === "heading" && pattern.heading !== v) style.value.z = u.value.w;
      pattern[key] = v;
      put();
    },
    enumerable: true,
  });
  return Object.defineProperties(source, {
    width: settable("width"), heading: settable("heading"), x: settable("x"), z: settable("z"),
    pattern: {
      get: () => MOW_PATTERNS[style.value.x],
      set(p: MowPattern) {
        if (style.value.x === code(p)) return;
        style.value.y = style.value.x;
        style.value.z = u.value.w;
        style.value.x = code(p);
      },
    },
    previousPattern: { get: () => MOW_PATTERNS[style.value.y], set: (p: MowPattern) => { style.value.y = code(p); } },
    previousHeading: { get: () => style.value.z * 180 / Math.PI, set: (v: number) => { style.value.z = v * Math.PI / 180; } },
  }) as CourseMower;
}
