# Tree feet and roots

A trunk's foot is not round: it flares, stands on ridges and has hollows between them. `footOf` gives that shape as plain numbers, so a physics engine can hit the foot that is drawn. The last section is a collider for it in Rust. Back to the [README](../README.md).

## Your own roots and stumps

Three options replace what the library draws at the ground:

- `ownRoots` (`true` by default, or `false`, or per-tree `Uint8Array` / `boolean[]` / `TreeInstance.ownRoots`): hides the library's procedural surface roots so nothing is drawn beyond the trunk's foot. Any tree referenced in `roots` also suppresses procedural roots automatically.
- `roots` / `trees.setRoots(roots)` (`TreeRoot[]` or `ROOT_STRIDE = 18` packed `Float32Array` via `packRoots`): draws straight 3D tapered-capsule surface roots along 2–4 world-space `[x, y, z, radius]` points per root, circular around the spine (top at `y + r`) with rounded joints, rounded tip `r_last`, and an underground skirt, within `< 5 mm` of the capsule surface and using the owning tree's bark and stand/canopy light without reading `world.ground`.
- `stump` (`number` e.g. `0.128`, or per-tree `Float32Array` / `TreeInstance.stump`): widens trunked trees below breast height (`1.3716 m`) inside Raile's (1982, USDA FS NC-224 eq. 2) upright axis-symmetric envelope `r(h) = trunkRadius * (1 + B * (1.3716 - clamp(h, 0, 1.3716)) / (clamp(h, 0, 1.3716) + 0.3048))` (`0 mm` outside, `0..5 mm` inward fluting), with single-stem variants and lean held at `0` up to `max(1.3716, crownBase)`. Shrubs (`architecture: "shrub"`) and `trunkRadius: NaN` trees keep no stump.

The library's own surface roots know nothing of your scene: a mature near stem with a flared foot grows three to six along its strongest ridges, and one can lie across a path. Turn them off (`ownRoots: false`) and pass your own if that matters. What is still missing from host-supplied roots is in the [roadmap](ROADMAP.md).

## The foot as numbers

For deterministic physics engines and level editors that need exact uneven trunk feet, buttress ridges, concave hollows, and multi-stem clumps (`birch`, `alder`, `willow`, `sycamore`, `eucalyptus`, shrubs, etc.) as plain versioned data:

```ts
import { type TreeInstance, type TreeSpecies, createTrees, footOf, speciesFootFacts } from "webgpu-trees";

export function treeWithItsFoot(species: TreeSpecies[], tree: TreeInstance) {
  // 1. The foot as numbers (no GPU, no DOM: Node and the browser alike).
  const foot = footOf(species[tree.species], tree);
  // 2. What the species says of its feet: isPalm, isShrub, hasButtresses, clumpShare, lowForkShare, stemRange.
  const facts = speciesFootFacts(species[tree.species]);
  // 3. Drawn from a stored or edited foot (or from a packed `Float32Array`: `packFeet`).
  const trees = createTrees({ trees: [{ ...tree, foot }], species, ownRoots: false });
  return { foot, facts, trees };
}
```

When `TreeInstance.foot` (or `TreesOptions.feet`) is provided, the shader renders that exact `TreeFoot` without regenerating, holds each stem pinned against wind and terrain-drape shear below `stem.top` (`<= 1.4 m`), and keeps a saved level unchanged when a later version of the library grows its feet otherwise.

### Data shape (`version = 1`)

- `TreeFoot`: `{ version: 1, raileB?: number, stems: TreeStemFoot[] }`
- `TreeStemFoot`:
  - `x, z`: world-space horizontal centerline offset from `instance.x, instance.z` at ground level `h = 0` (m).
  - `leanX, leanZ, bendX, bendZ`: quadratic world centerline offsets per height `h = worldY - instance.y` (m):
    $$X(h) = x + \text{leanX}\cdot h + \text{bendX}\cdot h^2, \qquad Z(h) = z + \text{leanZ}\cdot h + \text{bendZ}\cdot h^2$$
  - `top`: maximum height of the foot formula above `instance.y` (`<= 1.4 m`).
  - `radius, taper, flare, flareHeight, hollow`: basal taper/flare parameters (`radius > 0`, `flareHeight >= 0.05`).
  - `ridges`: `0..12` Gaussian buttress ridges `{ angle, out, width, height }`, where `angle` is world azimuth (`atan2(dz, dx)`) in `(-π, π]`, `out` is radial protrusion at ground level (m), `width >= 0.08` is angular `sigma` (rad), and `height` is the fade-out height (m).
- **Binary packing**: `packFoot(foot)` writes `[version, stemCount, hasRaileB, raileB]` followed for each stem by `row0 = [x, z, leanX, leanZ]`, `row1 = [bendX, bendZ, radius, top]`, `row2 = [taper, flare, flareHeight, ridgeCount * 4 + hollow]`, and `ridgeCount` vec4s `[angle, out, width, height]`. `packFeet(feet)` prefixes `ceil(N / 4)` vec4s of per-tree vec4 offsets (`0` = omitted).

### Exact radius formula & Rust reference implementation

Every height slice is strictly horizontal at `h = world_y - tree.y` clamped to `[0, stem.top]`. Around stem centerline `(X(h), Z(h))` at world angle `θ = atan2(p.z - tree.z - Z(h), p.x - tree.x - X(h))`:

$$r_{\text{axis}}(h) = \text{radius} \cdot \max(0.2,\; 1 - \text{taper}\cdot h) \cdot \left(1 + \text{flare} \cdot e^{-h / h_f}\right), \qquad h_f = \max(\text{flareHeight},\; 0.05)$$

$$\text{hol}(h) = \text{hollow} \cdot \left[\max\!\left(0,\; 1 - \frac{h}{1.25\,h_f}\right)\right]^2$$

$$r_{\text{ridges}}(h, \theta) = \sum_{\substack{k \\ h < H_k}} \text{out}_k \left(1 - \frac{h}{H_k}\right)^2 \exp\!\left(-\frac{1}{2} \left(\frac{\text{wrap}_\pi(\theta - \alpha_k)}{\sigma_k}\right)^2\right)$$

$$R(h, \theta) = \max\!\left(0.002,\;\; r_{\text{axis}}(h) - \text{hol}(h) + r_{\text{ridges}}(h, \theta)\right)$$

For a multi-stem tree (`stems.len() > 1`), the trunk surface is the boolean union (`min` signed distance) across all stems. Below is the exact copy-pasteable Rust collider implementation matching `src/foot.ts` and `src/engine.ts` to within `<= 5 mm`:

```rust
use std::f32::consts::TAU;

#[derive(Clone, Copy, Debug)]
pub struct TreeFootRidge {
    pub angle: f32,
    pub out: f32,
    pub width: f32,
    pub height: f32,
}

#[derive(Clone, Debug)]
pub struct TreeStemFoot {
    pub x: f32,
    pub z: f32,
    pub radius: f32,
    pub lean_x: f32,
    pub lean_z: f32,
    pub bend_x: f32,
    pub bend_z: f32,
    pub top: f32,
    pub taper: f32,
    pub flare: f32,
    pub flare_height: f32,
    pub hollow: f32,
    pub ridges: Vec<TreeFootRidge>,
}

#[inline]
pub fn wrap_angle_pi(d: f32) -> f32 {
    d - (d / TAU + 0.5).floor() * TAU
}

#[inline]
pub fn stem_center(s: &TreeStemFoot, h: f32) -> (f32, f32, f32, f32) {
    if h <= 0.0 {
        return (s.x, s.z, 0.0, 0.0);
    }
    if h <= s.top {
        return (
            s.x + s.lean_x * h + s.bend_x * h * h,
            s.z + s.lean_z * h + s.bend_z * h * h,
            s.lean_x + 2.0 * s.bend_x * h,
            s.lean_z + 2.0 * s.bend_z * h,
        );
    }
    let dx_top = s.lean_x + 2.0 * s.bend_x * s.top;
    let dz_top = s.lean_z + 2.0 * s.bend_z * s.top;
    let d = h - s.top;
    (
        s.x + s.lean_x * s.top + s.bend_x * s.top * s.top + dx_top * d,
        s.z + s.lean_z * s.top + s.bend_z * s.top * s.top + dz_top * d,
        dx_top,
        dz_top,
    )
}

pub fn stem_radius_and_grad(s: &TreeStemFoot, h: f32, theta: f32) -> (f32, f32, f32) {
    let hc = h.clamp(0.0, s.top);
    let hf = s.flare_height.max(0.05);
    let e_flare = (-hc / hf).exp();
    let taper_raw = 1.0 - s.taper * hc;
    let taper_k = taper_raw.max(0.2);
    let dtaper_dh = if taper_raw > 0.2 { -s.taper } else { 0.0 };
    let f_term = 1.0 + s.flare * e_flare;
    let df_dh = -s.flare * e_flare / hf;
    let r_axis = s.radius * taper_k * f_term;
    let dr_axis_dh = s.radius * (dtaper_dh * f_term + taper_k * df_dh);

    let h_hol = 1.25 * hf;
    let u_hol = (1.0 - hc / h_hol).max(0.0);
    let hol = s.hollow * u_hol * u_hol;
    let dhol_dh = if hc < h_hol { -2.0 * s.hollow * u_hol / h_hol } else { 0.0 };

    let mut r_sum = 0.0f32;
    let mut dr_dh_sum = 0.0f32;
    let mut dr_dth_sum = 0.0f32;
    for rd in &s.ridges {
        if hc >= rd.height || rd.height <= 1e-4 || rd.out <= 0.0 {
            continue;
        }
        let u = 1.0 - hc / rd.height;
        let v = u * u;
        let dv_dh = -2.0 * u / rd.height;
        let sig = rd.width.max(0.08);
        let dth = wrap_angle_pi(theta - rd.angle);
        let z = dth / sig;
        let g = (-0.5 * z * z).exp();
        r_sum += rd.out * v * g;
        dr_dh_sum += rd.out * dv_dh * g;
        dr_dth_sum += rd.out * v * (-g) * dth / (sig * sig);
    }

    let r_raw = r_axis - hol + r_sum;
    let r = r_raw.max(0.002);
    let dr_dh = if h > 0.0 && h < s.top && r_raw > 0.002 { dr_axis_dh - dhol_dh + dr_dh_sum } else { 0.0 };
    let dr_dth = if h >= 0.0 && h <= s.top && r_raw > 0.002 { dr_dth_sum } else { 0.0 };
    (r, dr_dh, dr_dth)
}

/// Exact outward point + unit normal on stem surface at height `h` and world azimuth `theta`.
pub fn stem_surface_and_normal(s: &TreeStemFoot, tree_pos: [f32; 3], h: f32, theta: f32) -> ([f32; 3], [f32; 3]) {
    let (cx, cz, dx_dh, dz_dh) = stem_center(s, h);
    let (r, dr_dh, dr_dth) = stem_radius_and_grad(s, h, theta);
    let (sn, cs) = theta.sin_cos();
    let pos = [tree_pos[0] + cx + r * cs, tree_pos[1] + h, tree_pos[2] + cz + r * sn];
    let t_tx = -r * sn + dr_dth * cs;
    let t_tz = r * cs + dr_dth * sn;
    let t_hx = dx_dh + dr_dh * cs;
    let t_hz = dz_dh + dr_dh * sn;
    let (nx, ny, nz) = (t_tz, t_hz * t_tx - t_hx * t_tz, -t_tx);
    let inv = 1.0 / (nx * nx + ny * ny + nz * nz).sqrt().max(1e-8);
    (pos, [nx * inv, ny * inv, nz * inv])
}

/// Union signed distance (m) below `stem.top` across all stems of a `TreeFoot`.
pub fn foot_signed_distance(stems: &[TreeStemFoot], tree_pos: [f32; 3], p_world: [f32; 3]) -> f32 {
    let hx = p_world[0] - tree_pos[0];
    let hy = p_world[1] - tree_pos[1];
    let hz = p_world[2] - tree_pos[2];
    let mut best = f32::INFINITY;
    for s in stems {
        let h = hy.clamp(0.0, s.top);
        let (cx, cz, _, _) = stem_center(s, h);
        let dx = hx - cx;
        let dz = hz - cz;
        let rho = (dx * dx + dz * dz).sqrt();
        let theta = dz.atan2(dx);
        let (r, dr_dh, dr_dth) = stem_radius_and_grad(s, h, theta);
        // Normal-projected distance keeps collision error < 5 mm even on steep buttress flanks.
        let grad_mag = (1.0 + dr_dh * dr_dh + (dr_dth / r.max(1e-3)).powi(2)).sqrt();
        let mut sd = (rho - r) / grad_mag;
        if hy > s.top {
            let dy = hy - s.top;
            sd = if sd > 0.0 { (sd * sd + dy * dy).sqrt() } else { dy };
        } else if hy < 0.0 {
            let dy = -hy;
            sd = if sd > 0.0 { (sd * sd + dy * dy).sqrt() } else { dy };
        }
        best = best.min(sd);
    }
    best
}
```
