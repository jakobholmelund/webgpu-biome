use std::collections::HashMap;

use crate::format::BONE_UNSKINNED;

pub const MAT_ROCK: u16 = 0;
pub const MAT_BARK: u16 = 1;
pub const MAT_PINE_NEEDLE: u16 = 2;
pub const MAT_BROADLEAF: u16 = 3;
pub const MAT_WEEPING_LEAF: u16 = 4;

#[derive(Clone, Debug, Default)]
pub struct SourceMesh {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub uvs: Vec<[f32; 2]>,
    pub indices: Vec<u32>,
    pub has_uvs: bool,
    /// Optional per-triangle material ID (`0` = rock, `1` = bark, `2` = pine needles, `3` = broadleaf, `4` = weeping).
    pub tri_materials: Vec<u16>,
    /// Optional per-triangle foliage flag (`true` = porous/disconnected leaves/needles eligible for voxelization).
    pub tri_is_foliage: Vec<bool>,
    /// Optional per-triangle bone index (`0xFFFF` = unskinned/static).
    pub tri_bones: Vec<u16>,
    /// Optional per-triangle linear albedo RGB for SGGX voxel brick fitting.
    pub tri_colors: Vec<[f32; 3]>,
}

#[inline]
fn hash3(x: i32, y: i32, z: i32, seed: u64) -> f32 {
    let mut h = (x as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (y as u64).wrapping_mul(0xBF58_476D_1CE4_E5B9)
        ^ (z as u64).wrapping_mul(0x94D0_49BB_1331_11EB)
        ^ seed.wrapping_mul(0x517C_C1B7_2722_0A95);
    h ^= h >> 30;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 27;
    h = h.wrapping_mul(0x94D0_49BB_1331_11EB);
    h ^= h >> 31;
    // Map to [-1.0, 1.0]
    ((h >> 40) as f32) * (2.0 / 16777215.0) - 1.0
}

#[inline]
fn smoothstep(t: f32) -> f32 {
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn lerp(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

fn value_noise3(x: f32, y: f32, z: f32, seed: u64) -> f32 {
    let ix = x.floor() as i32;
    let iy = y.floor() as i32;
    let iz = z.floor() as i32;
    let fx = smoothstep(x - ix as f32);
    let fy = smoothstep(y - iy as f32);
    let fz = smoothstep(z - iz as f32);

    let c000 = hash3(ix, iy, iz, seed);
    let c100 = hash3(ix + 1, iy, iz, seed);
    let c010 = hash3(ix, iy + 1, iz, seed);
    let c110 = hash3(ix + 1, iy + 1, iz, seed);
    let c001 = hash3(ix, iy, iz + 1, seed);
    let c101 = hash3(ix + 1, iy, iz + 1, seed);
    let c011 = hash3(ix, iy + 1, iz + 1, seed);
    let c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

    let x00 = lerp(c000, c100, fx);
    let x10 = lerp(c010, c110, fx);
    let x01 = lerp(c001, c101, fx);
    let x11 = lerp(c011, c111, fx);
    let y0 = lerp(x00, x10, fy);
    let y1 = lerp(x01, x11, fy);
    lerp(y0, y1, fz)
}

fn fbm3(x: f32, y: f32, z: f32, octaves: u32, seed: u64) -> f32 {
    let mut sum = 0.0f32;
    let mut amp = 0.5f32;
    let mut freq = 1.0f32;
    for oct in 0..octaves {
        sum += amp * value_noise3(x * freq, y * freq, z * freq, seed.wrapping_add(oct as u64 * 1013));
        freq *= 2.03;
        amp *= 0.5;
    }
    sum
}

fn ridged3(x: f32, y: f32, z: f32, octaves: u32, seed: u64) -> f32 {
    let mut sum = 0.0f32;
    let mut amp = 0.5f32;
    let mut freq = 1.0f32;
    let mut weight = 1.0f32;
    for oct in 0..octaves {
        let n = value_noise3(x * freq, y * freq, z * freq, seed.wrapping_add(oct as u64 * 1777));
        let r = (1.0 - n.abs()).powi(2) * weight;
        weight = (r * 1.8).clamp(0.15, 1.0);
        sum += r * amp;
        freq *= 2.11;
        amp *= 0.48;
    }
    sum
}

pub fn compute_area_weighted_normals(positions: &[[f32; 3]], indices: &[u32]) -> Vec<[f32; 3]> {
    let mut acc = vec![[0.0f32; 3]; positions.len()];
    for tri in indices.chunks_exact(3) {
        let (ia, ib, ic) = (tri[0] as usize, tri[1] as usize, tri[2] as usize);
        let a = positions[ia];
        let b = positions[ib];
        let c = positions[ic];
        let ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let n = [
            ab[1] * ac[2] - ab[2] * ac[1],
            ab[2] * ac[0] - ab[0] * ac[2],
            ab[0] * ac[1] - ab[1] * ac[0],
        ];
        for &idx in &[ia, ib, ic] {
            acc[idx][0] += n[0];
            acc[idx][1] += n[1];
            acc[idx][2] += n[2];
        }
    }
    for n in &mut acc {
        let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        if len > 1e-10 {
            n[0] /= len;
            n[1] /= len;
            n[2] /= len;
        } else {
            *n = [0.0, 1.0, 0.0];
        }
    }
    acc
}

/// Shared 6-face watertight cube-sphere generator with zero-duplication corner/edge welding.
fn build_cube_sphere_mesh<F>(subdiv: u32, eval_vertex: F) -> SourceMesh
where
    F: Fn([f32; 3]) -> ([f32; 3], [f32; 2]),
{
    assert!(subdiv >= 2, "subdiv must be >= 2");
    let s = subdiv as i32;
    let inv_s = 1.0 / (subdiv as f32);

    // 6 faces: (start, u_step, v_step) in integer cube coordinates [-s..=s]^3.
    // Every face satisfies u_step x v_step == outward face normal (CCW outward winding).
    let faces: [([i32; 3], [i32; 3], [i32; 3]); 6] = [
        ([s, -s, s], [0, 0, -2], [0, 2, 0]),    // +X
        ([-s, -s, -s], [0, 0, 2], [0, 2, 0]),   // -X
        ([-s, s, s], [2, 0, 0], [0, 0, -2]),    // +Y
        ([-s, -s, -s], [2, 0, 0], [0, 0, 2]),   // -Y
        ([-s, -s, s], [2, 0, 0], [0, 2, 0]),    // +Z
        ([s, -s, -s], [-2, 0, 0], [0, 2, 0]),   // -Z
    ];

    let expected_verts = 6 * (subdiv as usize) * (subdiv as usize) + 2;
    let expected_tris = 12 * (subdiv as usize) * (subdiv as usize);

    let mut grid_to_vid: HashMap<(i32, i32, i32), u32> = HashMap::with_capacity(expected_verts);
    let mut positions: Vec<[f32; 3]> = Vec::with_capacity(expected_verts);
    let mut uvs: Vec<[f32; 2]> = Vec::with_capacity(expected_verts);
    let mut indices: Vec<u32> = Vec::with_capacity(expected_tris * 3);

    for (start, u_step, v_step) in faces {
        let row = (subdiv + 1) as usize;
        let mut face_vids = vec![0u32; row * row];
        for v in 0..=subdiv {
            for u in 0..=subdiv {
                let gx = start[0] + (u as i32) * u_step[0] + (v as i32) * v_step[0];
                let gy = start[1] + (u as i32) * u_step[1] + (v as i32) * v_step[1];
                let gz = start[2] + (u as i32) * u_step[2] + (v as i32) * v_step[2];
                let key = (gx, gy, gz);
                let vid = *grid_to_vid.entry(key).or_insert_with(|| {
                    let id = positions.len() as u32;
                    let cx = (gx as f32) * inv_s;
                    let cy = (gy as f32) * inv_s;
                    let cz = (gz as f32) * inv_s;
                    let cx2 = cx * cx;
                    let cy2 = cy * cy;
                    let cz2 = cz * cz;
                    let sx = cx * (1.0 - cy2 * 0.5 - cz2 * 0.5 + cy2 * cz2 / 3.0).max(0.0).sqrt();
                    let sy = cy * (1.0 - cz2 * 0.5 - cx2 * 0.5 + cz2 * cx2 / 3.0).max(0.0).sqrt();
                    let sz = cz * (1.0 - cx2 * 0.5 - cy2 * 0.5 + cx2 * cy2 / 3.0).max(0.0).sqrt();
                    let len = (sx * sx + sy * sy + sz * sz).sqrt().max(1e-8);
                    let dir = [sx / len, sy / len, sz / len];
                    let (pos, uv) = eval_vertex(dir);
                    positions.push(pos);
                    uvs.push(uv);
                    id
                });
                face_vids[(v as usize) * row + (u as usize)] = vid;
            }
        }
        for v in 0..subdiv as usize {
            for u in 0..subdiv as usize {
                let i00 = face_vids[v * row + u];
                let i10 = face_vids[v * row + u + 1];
                let i11 = face_vids[(v + 1) * row + u + 1];
                let i01 = face_vids[(v + 1) * row + u];
                indices.extend_from_slice(&[i00, i10, i11, i00, i11, i01]);
            }
        }
    }

    let normals = compute_area_weighted_normals(&positions, &indices);
    SourceMesh {
        positions,
        normals,
        uvs,
        indices,
        has_uvs: true,
        tri_materials: Vec::new(),
        tri_is_foliage: Vec::new(),
        tri_bones: Vec::new(),
        tri_colors: Vec::new(),
    }
}

/// Deterministic watertight genus-0 sculpted alpine/coastal cliff crag.
/// Produces exactly `12 * subdiv * subdiv` triangles (`subdiv = 206` => `509,232` triangles).
pub fn generate_procedural_cliff(subdiv: u32, seed: u64) -> SourceMesh {
    build_cube_sphere_mesh(subdiv, |dir| {
        // Cliff crag silhouette envelope: broad rugged base, tall tapered spire with slight overhang
        let height_t = (dir[1] * 0.5 + 0.5).clamp(0.0, 1.0);
        let taper = 1.12 - 0.34 * height_t * height_t;
        let overhang = 0.22 * (height_t * std::f32::consts::PI).sin() * dir[2].max(-0.4);

        // Multi-scale rock sculpting: broad fracture blocks + sharp ridges + sedimentary strata + fine crags
        let p_macro = [dir[0] * 1.9, dir[1] * 2.4, dir[2] * 1.9];
        let macro_disp = fbm3(p_macro[0], p_macro[1], p_macro[2], 4, seed) * 0.30;
        let ridge_disp = (ridged3(dir[0] * 3.1, dir[1] * 2.6, dir[2] * 3.1, 5, seed ^ 0xA5A5) - 0.38) * 0.28;

        // Horizontal strata terraces warped slightly by macro noise
        let strata_phase = (dir[1] * 7.5 + macro_disp * 2.2) * std::f32::consts::TAU;
        let strata_ledge = (strata_phase.sin() * 0.5 + (strata_phase * 2.0).sin() * 0.22) * 0.055;

        // Fine sub-meter fracture chiseled detail (gives rich micro-triangle variation for LOD)
        let fine_disp = fbm3(dir[0] * 11.5, dir[1] * 13.0, dir[2] * 11.5, 4, seed ^ 0x55AA) * 0.055;
        let micro_crag = (ridged3(dir[0] * 22.0, dir[1] * 24.0, dir[2] * 22.0, 2, seed ^ 0xF00D) - 0.25) * 0.022;

        // Keep the bottom flattened gently so the cliff seats cleanly on terrain
        let base_flatten = if dir[1] < -0.55 {
            let k = ((-0.55 - dir[1]) / 0.45).clamp(0.0, 1.0);
            1.0 - 0.35 * smoothstep(k)
        } else {
            1.0
        };

        let radial = (1.0 + macro_disp + ridge_disp + strata_ledge + fine_disp + micro_crag).max(0.32);

        // World dimensions: ~13 m wide x ~16 m tall x ~10 m deep, resting near y = 0
        let px = (dir[0] * radial * taper + overhang * 0.35) * 6.5;
        let py = (dir[1] * radial * base_flatten + 0.72) * 7.8;
        let pz = (dir[2] * radial * taper + overhang) * 5.2;

        // Seamless-friendly cylindrical + height UV
        let u = (dir[2].atan2(dir[0]) / std::f32::consts::TAU) + 0.5;
        let v = height_t * 2.0;
        ([px, py, pz], [u * 3.0, v * 3.0])
    })
}

/// Deterministic watertight genus-0 crag/outcrop in `webgpu-rocks` unit rock coordinate space:
/// `x` in ~`[-1.08, 1.08]`, `z` in ~`[-1.05, 0.90]` (rear `-Z` broadens into slopes), `y` in ~`[-0.42, 1.02]`
/// so `embed * height` sockets cleanly below `y = 0`, and `uv.y` stores normalized height `h01 in [0, 1]`.
pub fn generate_procedural_unit_rock(subdiv: u32, seed: u64) -> SourceMesh {
    // 14 deterministic planar fracture cuts for crisp geological facets
    let mut planes = Vec::with_capacity(14);
    for i in 0..14 {
        let u = hash3(i * 17, i * 31, 5, seed ^ 0x41C7);
        let phi = (hash3(i * 43, i * 19, 11, seed ^ 0x9E37) * 0.5 + 0.5) * std::f32::consts::TAU;
        let r = (1.0 - u * u).max(0.0).sqrt();
        let nx = r * phi.cos();
        let ny = u * 0.45 + 0.12;
        let nz = r * phi.sin();
        let nl = (nx * nx + ny * ny + nz * nz).sqrt().max(1e-6);
        let d = 0.74 + (hash3(i * 59, i * 7, 23, seed ^ 0xBADC) * 0.5 + 0.5) * 0.22;
        planes.push([nx / nl, ny / nl, nz / nl, d]);
    }

    build_cube_sphere_mesh(subdiv, |dir| {
        // Superquadric blockiness + rear hillside flare matching `makeRockGeometry("cliff")`
        let plan = (dir[0].abs().powf(3.0) + dir[2].abs().powf(3.0)).powf(1.0 / 3.0);
        let sq = (plan.powf(5.5) + dir[1].abs().powf(5.5)).max(1e-6).powf(-1.0 / 5.5);
        let bx = dir[0] * sq;
        let by = dir[1] * sq;
        let bz = dir[2] * sq;

        // Multi-scale fracture ridges, bedding ledges, and chiseled crags
        let macro_disp = fbm3(dir[0] * 1.85, dir[1] * 2.2, dir[2] * 1.85, 4, seed) * 0.22;
        let ridge_disp = (ridged3(dir[0] * 3.0, dir[1] * 2.7, dir[2] * 3.0, 4, seed ^ 0xA5A5) - 0.36) * 0.20;
        let strata_phase = (by * 4.2 + macro_disp * 1.4) * std::f32::consts::TAU;
        let strata_ledge = (strata_phase.sin() * 0.55 + (strata_phase * 2.0).sin() * 0.25) * 0.045;
        let fine_disp = fbm3(dir[0] * 9.5, dir[1] * 11.0, dir[2] * 9.5, 3, seed ^ 0x55AA) * 0.036;
        let micro_crag = (ridged3(dir[0] * 18.0, dir[1] * 20.0, dir[2] * 18.0, 2, seed ^ 0xF00D) - 0.25) * 0.016;

        let disp = (1.0 + macro_disp + ridge_disp + strata_ledge + fine_disp + micro_crag).clamp(0.45, 1.32);
        let mut x = bx * disp;
        let mut y = by * disp;
        let mut z = bz * disp;

        // Broaden -Z uphill flank and keep +Z front face proud
        let rear_blend = ((-dir[2] - 0.2).max(0.0) / 0.8).clamp(0.0, 1.0);
        let rear_flank = rear_blend * (0.75 - by.max(0.0)).max(0.0) * 0.28;
        z *= if z < 0.0 { 0.92 + rear_flank * 0.45 } else { 0.76 };
        x *= 1.0 + rear_flank * 0.2;

        // Angular planar cuts
        for pl in &planes {
            let dist = x * pl[0] + y * pl[1] + z * pl[2];
            if dist > pl[3] {
                let excess = dist - pl[3];
                x -= pl[0] * excess * 0.90;
                y -= pl[1] * excess * 0.90;
                z -= pl[2] * excess * 0.90;
            }
        }

        // Normalize into unit rock coordinates: y in [-0.42, 1.02], x in [-1.08, 1.08], z in [-1.05, 0.90]
        let ny = if y >= 0.0 { y * 0.92 } else { y * 0.40 };
        let px = x.clamp(-1.08, 1.08);
        let py = ny.clamp(-0.42, 1.02);
        let pz = z.clamp(-1.05, 0.90);

        let u = (dir[2].atan2(dir[0]) / std::f32::consts::TAU) + 0.5;
        let h01 = ((py + 0.42) / 1.44).clamp(0.0, 1.0);
        ([px, py, pz], [u, h01])
    })
}

/// Deterministic watertight genus-0 glacial-rounded erratic boulder in `webgpu-rocks` unit space.
/// Features smooth triaxial rounding, subtle exfoliation spalls, and a gently seated base (no sharp cliff shear).
pub fn generate_procedural_unit_erratic(subdiv: u32, seed: u64) -> SourceMesh {
    build_cube_sphere_mesh(subdiv, |dir| {
        // Rounded triaxial ellipsoid slightly elongated horizontally with a flatter base
        let rx = 1.0 + 0.14 * hash3(3, 11, 17, seed ^ 0xE11A);
        let rz = 0.88 + 0.16 * hash3(7, 23, 31, seed ^ 0xE11B);
        let bx = dir[0] * rx;
        let by = dir[1] * 0.86;
        let bz = dir[2] * rz;

        // Soft macro swell + subtle glacial exfoliation plates + fine grain
        let macro_swell = fbm3(dir[0] * 1.45, dir[1] * 1.55, dir[2] * 1.45, 3, seed ^ 0x1011) * 0.18;
        let exfoliate = (fbm3(dir[0] * 3.8, dir[1] * 3.2, dir[2] * 3.8, 3, seed ^ 0x2022) - 0.05) * 0.06;
        let fine_grain = fbm3(dir[0] * 10.0, dir[1] * 10.0, dir[2] * 10.0, 3, seed ^ 0x3033) * 0.022;
        let disp = (1.0 + macro_swell + exfoliate + fine_grain).clamp(0.62, 1.25);

        let mut x = bx * disp;
        let mut y = by * disp;
        let z = bz * disp;

        // Gentle flat bottom seating so erratic rests naturally on soil/turf/sand
        if y < -0.18 {
            y = -0.18 + (y + 0.18) * 0.42;
        }
        // Subtle top dome asymmetry
        if y > 0.25 {
            x += 0.06 * smoothstep(((y - 0.25) / 0.7).clamp(0.0, 1.0));
        }

        let px = x.clamp(-1.08, 1.08);
        let py = y.clamp(-0.42, 1.02);
        let pz = z.clamp(-1.05, 0.90);

        let u = (dir[2].atan2(dir[0]) / std::f32::consts::TAU) + 0.5;
        let h01 = ((py + 0.42) / 1.44).clamp(0.0, 1.0);
        ([px, py, pz], [u, h01])
    })
}

/// Deterministic watertight genus-0 bedded sedimentary karst outcrop in `webgpu-rocks` unit space.
/// Emphasizes crisp horizontal bedding ledges, stepped overhanging caps, and vertical solution fissures.
pub fn generate_procedural_unit_karst(subdiv: u32, seed: u64) -> SourceMesh {
    build_cube_sphere_mesh(subdiv, |dir| {
        // Horizontally elongated blocky karst table
        let plan = (dir[0].abs().powf(4.2) + dir[2].abs().powf(4.2)).powf(1.0 / 4.2);
        let sq = (plan.powf(6.0) + dir[1].abs().powf(6.0)).max(1e-6).powf(-1.0 / 6.0);
        let bx = dir[0] * sq * 1.04;
        let by = dir[1] * sq * 0.96;
        let bz = dir[2] * sq * 0.92;

        // Prominent stepped sedimentary strata shelves (undercuts + projecting beds)
        let dip = bx * 0.12 - bz * 0.08;
        let strata_coord = (by + dip) * 4.8 + fbm3(dir[0] * 1.4, dir[1] * 0.8, dir[2] * 1.4, 2, seed ^ 0x4100) * 0.35;
        let bed_frac = strata_coord - strata_coord.floor();
        // Terraced profile: sharp outward shelf near bed top, undercut recess at bed base
        let bed_step = smoothstep((bed_frac / 0.28).clamp(0.0, 1.0)) * 0.16
            - smoothstep(((bed_frac - 0.72) / 0.28).clamp(0.0, 1.0)) * 0.10;

        // Vertical karst solution fissures along XZ joints
        let joint_x = ((bx * 2.3 + fbm3(dir[0] * 2.0, dir[1] * 1.5, dir[2] * 2.0, 2, seed ^ 0x4200) * 0.25) * std::f32::consts::PI).cos().abs();
        let joint_z = ((bz * 2.1 + 0.6) * std::f32::consts::PI).cos().abs();
        let joint_t = ((joint_x.min(joint_z) - 0.08) / (0.36 - 0.08)).clamp(0.0, 1.0);
        let fissure = (1.0 - smoothstep(joint_t)) * 0.18;

        let fine = fbm3(dir[0] * 11.0, dir[1] * 7.5, dir[2] * 11.0, 3, seed ^ 0x4300) * 0.038;
        let radial_xz = (1.0 + bed_step - fissure + fine).clamp(0.42, 1.24);

        let x = bx * radial_xz;
        let mut y = by * (0.94 + fine * 0.45);
        let mut z = bz * radial_xz;

        // Broaden -Z hillside anchor and flatten top table bed slightly
        if dir[2] < -0.15 {
            let rear = ((-dir[2] - 0.15) / 0.85).clamp(0.0, 1.0);
            z *= 1.0 + rear * 0.22;
        }
        if y > 0.72 {
            y = 0.72 + (y - 0.72) * 0.35;
        }
        let ny = if y >= 0.0 { y * 0.94 } else { y * 0.40 };

        let px = x.clamp(-1.08, 1.08);
        let py = ny.clamp(-0.42, 1.02);
        let pz = z.clamp(-1.05, 0.90);

        let u = (dir[2].atan2(dir[0]) / std::f32::consts::TAU) + 0.5;
        let h01 = ((py + 0.42) / 1.44).clamp(0.0, 1.0);
        ([px, py, pz], [u, h01])
    })
}

/// Deterministic watertight genus-0 clustered hexagonal columnar basalt outcrop in `webgpu-rocks` unit space.
/// Builds 9 organ-pipe hexagonal columns of staggered heights welded into a single closed manifold.
pub fn generate_procedural_unit_basalt(subdiv: u32, seed: u64) -> SourceMesh {
    // 9 column centers in XZ plus staggered column top heights & hex orientation
    let mut cols: [(f32, f32, f32, f32); 9] = [(0.0, 0.0, 0.96, 0.0); 9];
    for idx in 0..9usize {
        if idx == 0 {
            cols[0] = (0.04, -0.04, 0.98, 0.15);
        } else {
            let i = idx as i32;
            let a = ((idx - 1) as f32) * (std::f32::consts::TAU / 8.0)
                + hash3(i * 13, 5, 7, seed ^ 0xB501) * 0.24;
            let rad = 0.52 + (hash3(i * 29, 11, 3, seed ^ 0xB502) * 0.5 + 0.5) * 0.20;
            let h = 0.44 + (hash3(i * 41, 17, 9, seed ^ 0xB503) * 0.5 + 0.5) * 0.46;
            let rot = hash3(i * 53, 19, 23, seed ^ 0xB504) * 0.5;
            cols[idx] = (a.cos() * rad, a.sin() * rad - 0.05, h, rot);
        }
    }

    build_cube_sphere_mesh(subdiv, |dir| {
        // Horizontal radial direction aligned to nearest basalt column Voronoi sector
        let h_len = (dir[0] * dir[0] + dir[2] * dir[2]).sqrt();
        let ux = if h_len > 1e-4 { dir[0] / h_len } else { 1.0 };
        let uz = if h_len > 1e-4 { dir[2] / h_len } else { 0.0 };

        // Project onto equatorial prism direction to evaluate clustered hex column profile
        let probe_x = ux * 0.56;
        let probe_z = uz * 0.56;
        let mut best_d2 = 1e9f32;
        let mut second_d2 = 1e9f32;
        let mut best_col = cols[0];
        for &c in &cols {
            let dx = probe_x - c.0;
            let dz = probe_z - c.1;
            let d2 = dx * dx + dz * dz;
            if d2 < best_d2 {
                second_d2 = best_d2;
                best_d2 = d2;
                best_col = c;
            } else if d2 < second_d2 {
                second_d2 = d2;
            }
        }

        // Crisp column-to-column groove where Voronoi cells meet + hexagonal 6-facet side walls
        let border_gap = (second_d2.sqrt() - best_d2.sqrt()).clamp(0.0, 0.35);
        let seam_groove = (1.0 - smoothstep((border_gap / 0.085).clamp(0.0, 1.0))) * 0.16;
        let rel_angle = (probe_z - best_col.1).atan2(probe_x - best_col.0) + best_col.3;
        let hex_angle = ((rel_angle / (std::f32::consts::TAU / 6.0)).fract() - 0.5) * (std::f32::consts::TAU / 6.0);
        let hex_wall = (1.0 / hex_angle.cos().max(0.76)).min(1.16);

        // Stepped organ-pipe top height controlled by sector's column height + horizontal cooling joints
        let col_top = best_col.2;
        let cooling_joints = ((dir[1] * 5.5 + best_col.0 * 1.3).sin().abs().powf(8.0)) * 0.032;
        let fine = fbm3(dir[0] * 12.0, dir[1] * 9.0, dir[2] * 12.0, 3, seed ^ 0xB505) * 0.022;

        // Vertical prism side profile: full radius below column top, bevelled crisp prism cap above
        let wall_profile = (1.0 - dir[1].abs().powf(8.0)).max(0.0).sqrt().max(h_len);
        let base_r = (wall_profile * hex_wall * (1.0 - seam_groove + cooling_joints + fine)).clamp(0.42, 1.12);

        let x = (dir[0] / h_len.max(1e-4)) * base_r * (1.0 - dir[1].max(0.0).powf(10.0) * 0.38).max(0.25) * h_len.min(1.0)
            + dir[0] * 0.36 * (1.0 - h_len);
        let z = (dir[2] / h_len.max(1e-4)) * base_r * (1.0 - dir[1].max(0.0).powf(10.0) * 0.38).max(0.25) * h_len.min(1.0)
            + dir[2] * 0.34 * (1.0 - h_len)
            - 0.04;
        let y_raw = if dir[1] >= 0.0 {
            smoothstep(dir[1]) * col_top
        } else {
            dir[1] * 0.40
        };

        let px = x.clamp(-1.08, 1.08);
        let py = (y_raw + fine * 0.4).clamp(-0.42, 1.02);
        let pz = z.clamp(-1.05, 0.90);

        let u = (dir[2].atan2(dir[0]) / std::f32::consts::TAU) + 0.5;
        let h01 = ((py + 0.42) / 1.44).clamp(0.0, 1.0);
        ([px, py, pz], [u, h01])
    })
}

/// Deterministic open-boundary cliff wall patch for open-mesh crack verification tests.
pub fn generate_procedural_open_cliff_wall(grid_x: u32, grid_y: u32, seed: u64) -> SourceMesh {
    assert!(grid_x >= 2 && grid_y >= 2);
    let cols = (grid_x + 1) as usize;
    let rows = (grid_y + 1) as usize;
    let mut positions = Vec::with_capacity(cols * rows);
    let mut uvs = Vec::with_capacity(cols * rows);
    let mut indices = Vec::with_capacity((grid_x as usize) * (grid_y as usize) * 6);

    for y in 0..rows {
        let v = (y as f32) / (grid_y as f32);
        for x in 0..cols {
            let u = (x as f32) / (grid_x as f32);
            let wx = (u - 0.5) * 20.0;
            let wy = v * 14.0;
            let disp = fbm3(u * 3.5, v * 3.5, 0.3, 4, seed) * 2.2
                + (ridged3(u * 8.0, v * 7.0, 1.1, 3, seed ^ 0x33) - 0.3) * 0.9
                + (v * 18.0).sin() * 0.25;
            positions.push([wx, wy, disp]);
            uvs.push([u * 4.0, v * 3.0]);
        }
    }

    for y in 0..grid_y as usize {
        for x in 0..grid_x as usize {
            let i00 = (y * cols + x) as u32;
            let i10 = (y * cols + x + 1) as u32;
            let i11 = ((y + 1) * cols + x + 1) as u32;
            let i01 = ((y + 1) * cols + x) as u32;
            indices.extend_from_slice(&[i00, i10, i11, i00, i11, i01]);
        }
    }

    let normals = compute_area_weighted_normals(&positions, &indices);
    SourceMesh {
        positions,
        normals,
        uvs,
        indices,
        has_uvs: true,
        tri_materials: Vec::new(),
        tri_is_foliage: Vec::new(),
        tri_bones: Vec::new(),
        tri_colors: Vec::new(),
    }
}

#[inline]
fn hash01_u64(a: u64, b: u64) -> f32 {
    let mut h = a
        .wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ b.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 30;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 27;
    h = h.wrapping_mul(0x94D0_49BB_1331_11EB);
    h ^= h >> 31;
    ((h >> 40) as f32) / 16777215.0
}

#[inline]
fn norm3(v: [f32; 3]) -> [f32; 3] {
    let l = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if l > 1e-8 {
        [v[0] / l, v[1] / l, v[2] / l]
    } else {
        [0.0, 1.0, 0.0]
    }
}

#[inline]
fn cross3p(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn basis_from_dir(dir: [f32; 3]) -> ([f32; 3], [f32; 3], [f32; 3]) {
    let d = norm3(dir);
    let ref_v = if d[1].abs() < 0.9 {
        [0.0, 1.0, 0.0]
    } else {
        [1.0, 0.0, 0.0]
    };
    let side = norm3(cross3p(d, ref_v));
    let up = norm3(cross3p(side, d));
    (d, side, up)
}

#[derive(Clone, Copy)]
struct TriAttrs {
    mat: u16,
    foliage: bool,
    bone: u16,
    col: [f32; 3],
}

impl TriAttrs {
    fn wood(mat: u16, bone: u16, col: [f32; 3]) -> Self {
        Self {
            mat,
            foliage: false,
            bone,
            col,
        }
    }

    fn foliage(mat: u16, bone: u16, col: [f32; 3]) -> Self {
        Self {
            mat,
            foliage: true,
            bone,
            col,
        }
    }
}

#[derive(Clone, Copy)]
struct BladeFrame {
    foot: [f32; 3],
    dir: [f32; 3],
    across: [f32; 3],
    normal: [f32; 3],
}

struct FoliageBuilder {
    positions: Vec<[f32; 3]>,
    normals: Vec<[f32; 3]>,
    uvs: Vec<[f32; 2]>,
    indices: Vec<u32>,
    tri_materials: Vec<u16>,
    tri_is_foliage: Vec<bool>,
    tri_bones: Vec<u16>,
    tri_colors: Vec<[f32; 3]>,
}

impl FoliageBuilder {
    fn new() -> Self {
        Self {
            positions: Vec::new(),
            normals: Vec::new(),
            uvs: Vec::new(),
            indices: Vec::new(),
            tri_materials: Vec::new(),
            tri_is_foliage: Vec::new(),
            tri_bones: Vec::new(),
            tri_colors: Vec::new(),
        }
    }

    fn push_vert(&mut self, p: [f32; 3], n: [f32; 3], uv: [f32; 2]) -> u32 {
        let id = self.positions.len() as u32;
        self.positions.push(p);
        self.normals.push(norm3(n));
        self.uvs.push(uv);
        id
    }

    fn push_tri(&mut self, a: u32, b: u32, c: u32, attrs: TriAttrs) {
        self.indices.extend_from_slice(&[a, b, c]);
        self.tri_materials.push(attrs.mat);
        self.tri_is_foliage.push(attrs.foliage);
        self.tri_bones.push(attrs.bone);
        self.tri_colors.push(attrs.col);
    }

    /// Emit a watertight closed tapered woody tube along `pts` with radii `radii`.
    fn add_closed_tube(
        &mut self,
        pts: &[[f32; 3]],
        radii: &[f32],
        sides: usize,
        attrs: TriAttrs,
        seed: u64,
    ) {
        if pts.len() < 2 || sides < 3 {
            return;
        }
        let mut rings: Vec<Vec<u32>> = Vec::with_capacity(pts.len());
        let mut prev_side = [1.0f32, 0.0, 0.0];
        for i in 0..pts.len() {
            let dir = if i == 0 {
                norm3([
                    pts[1][0] - pts[0][0],
                    pts[1][1] - pts[0][1],
                    pts[1][2] - pts[0][2],
                ])
            } else if i + 1 == pts.len() {
                norm3([
                    pts[i][0] - pts[i - 1][0],
                    pts[i][1] - pts[i - 1][1],
                    pts[i][2] - pts[i - 1][2],
                ])
            } else {
                norm3([
                    pts[i + 1][0] - pts[i - 1][0],
                    pts[i + 1][1] - pts[i - 1][1],
                    pts[i + 1][2] - pts[i - 1][2],
                ])
            };
            let (_, mut side, mut up) = basis_from_dir(dir);
            if i > 0 {
                let d = prev_side[0] * dir[0] + prev_side[1] * dir[1] + prev_side[2] * dir[2];
                let proj = [
                    prev_side[0] - dir[0] * d,
                    prev_side[1] - dir[1] * d,
                    prev_side[2] - dir[2] * d,
                ];
                let pl = (proj[0] * proj[0] + proj[1] * proj[1] + proj[2] * proj[2]).sqrt();
                if pl > 1e-4 {
                    side = [proj[0] / pl, proj[1] / pl, proj[2] / pl];
                    up = norm3(cross3p(side, dir));
                }
            }
            prev_side = side;

            let v_uv = i as f32 / (pts.len() - 1) as f32;
            let mut ring = Vec::with_capacity(sides);
            for s in 0..sides {
                let ang = (s as f32 / sides as f32) * std::f32::consts::TAU;
                let n = [
                    side[0] * ang.cos() + up[0] * ang.sin(),
                    side[1] * ang.cos() + up[1] * ang.sin(),
                    side[2] * ang.cos() + up[2] * ang.sin(),
                ];
                let furrow = 1.0 + 0.08 * value_noise3(
                    pts[i][0] * 3.5 + n[0] * 2.0,
                    pts[i][1] * 1.4,
                    pts[i][2] * 3.5 + n[2] * 2.0,
                    seed,
                );
                let r = radii[i] * furrow;
                let p = [
                    pts[i][0] + n[0] * r,
                    pts[i][1] + n[1] * r,
                    pts[i][2] + n[2] * r,
                ];
                ring.push(self.push_vert(p, n, [s as f32 / sides as f32, v_uv]));
            }
            rings.push(ring);
        }

        // Side quads (outward CCW)
        for i in 0..(rings.len() - 1) {
            let r0 = &rings[i];
            let r1 = &rings[i + 1];
            for s in 0..sides {
                let sn = (s + 1) % sides;
                self.push_tri(r0[s], r0[sn], r1[sn], attrs);
                self.push_tri(r0[s], r1[sn], r1[s], attrs);
            }
        }

        // Bottom cap (outward -dir)
        let d0 = norm3([
            pts[0][0] - pts[1][0],
            pts[0][1] - pts[1][1],
            pts[0][2] - pts[1][2],
        ]);
        let c0 = self.push_vert(pts[0], d0, [0.5, 0.0]);
        for s in 0..sides {
            let sn = (s + 1) % sides;
            self.push_tri(c0, rings[0][sn], rings[0][s], attrs);
        }

        // Top cap (outward +dir)
        let last = pts.len() - 1;
        let d1 = norm3([
            pts[last][0] - pts[last - 1][0],
            pts[last][1] - pts[last - 1][1],
            pts[last][2] - pts[last - 1][2],
        ]);
        let c1 = self.push_vert(pts[last], d1, [0.5, 1.0]);
        for s in 0..sides {
            let sn = (s + 1) % sides;
            self.push_tri(c1, rings[last][s], rings[last][sn], attrs);
        }
    }

    /// Emit a crisp 3D double-sided curved needle blade (4 tris = front+back V-ridge, zero alpha cards).
    fn add_needle_3d(
        &mut self,
        frame: BladeFrame,
        len: f32,
        width: f32,
        bow: f32,
        attrs: TriAttrs,
    ) {
        let BladeFrame {
            foot,
            dir: axis,
            across: side,
            normal: up,
        } = frame;
        let mid = [
            foot[0] + axis[0] * (len * 0.48) + up[0] * (len * bow),
            foot[1] + axis[1] * (len * 0.48) + up[1] * (len * bow) - len * 0.06,
            foot[2] + axis[2] * (len * 0.48) + up[2] * (len * bow),
        ];
        let tip = [
            foot[0] + axis[0] * len,
            foot[1] + axis[1] * len - len * 0.16,
            foot[2] + axis[2] * len,
        ];
        let ml = [
            mid[0] - side[0] * width,
            mid[1] - side[1] * width,
            mid[2] - side[2] * width,
        ];
        let mr = [
            mid[0] + side[0] * width,
            mid[1] + side[1] * width,
            mid[2] + side[2] * width,
        ];
        let n_up = norm3(up);
        let n_dn = [-n_up[0], -n_up[1], -n_up[2]];

        // Upper face (2 tris)
        let f_u = self.push_vert(foot, n_up, [0.5, 0.0]);
        let l_u = self.push_vert(ml, norm3([n_up[0] - side[0] * 0.45, n_up[1] - side[1] * 0.45, n_up[2] - side[2] * 0.45]), [0.0, 0.5]);
        let r_u = self.push_vert(mr, norm3([n_up[0] + side[0] * 0.45, n_up[1] + side[1] * 0.45, n_up[2] + side[2] * 0.45]), [1.0, 0.5]);
        let t_u = self.push_vert(tip, n_up, [0.5, 1.0]);
        self.push_tri(f_u, l_u, r_u, attrs);
        self.push_tri(l_u, t_u, r_u, attrs);

        // Lower face (2 tris, flipped winding)
        let f_d = self.push_vert(foot, n_dn, [0.5, 0.0]);
        let l_d = self.push_vert(ml, n_dn, [0.0, 0.5]);
        let r_d = self.push_vert(mr, n_dn, [1.0, 0.5]);
        let t_d = self.push_vert(tip, n_dn, [0.5, 1.0]);
        self.push_tri(f_d, r_d, l_d, attrs);
        self.push_tri(l_d, r_d, t_d, attrs);
    }

    /// Emit a 3D folded broadleaf blade (double-sided 8 tris with midrib crease & natural camber).
    fn add_leaf_blade_3d(
        &mut self,
        frame: BladeFrame,
        len: f32,
        half_w: f32,
        hang: f32,
        attrs: TriAttrs,
    ) {
        let BladeFrame {
            foot,
            dir: shoot,
            across,
            normal,
        } = frame;
        let mid_c = [
            foot[0] + shoot[0] * (len * 0.48) - normal[0] * (len * 0.03),
            foot[1] + shoot[1] * (len * 0.48) - normal[1] * (len * 0.03) - len * hang * 0.06,
            foot[2] + shoot[2] * (len * 0.48) - normal[2] * (len * 0.03),
        ];
        let mid_l = [
            mid_c[0] - across[0] * half_w + normal[0] * (len * 0.055),
            mid_c[1] - across[1] * half_w + normal[1] * (len * 0.055),
            mid_c[2] - across[2] * half_w + normal[2] * (len * 0.055),
        ];
        let mid_r = [
            mid_c[0] + across[0] * half_w + normal[0] * (len * 0.055),
            mid_c[1] + across[1] * half_w + normal[1] * (len * 0.055),
            mid_c[2] + across[2] * half_w + normal[2] * (len * 0.055),
        ];
        let tip = [
            foot[0] + shoot[0] * len,
            foot[1] + shoot[1] * len - len * (0.08 + 0.14 * hang),
            foot[2] + shoot[2] * len,
        ];
        let n_up = norm3(normal);
        let n_l = norm3([n_up[0] - across[0] * 0.22, n_up[1] - across[1] * 0.22, n_up[2] - across[2] * 0.22]);
        let n_r = norm3([n_up[0] + across[0] * 0.22, n_up[1] + across[1] * 0.22, n_up[2] + across[2] * 0.22]);
        let n_dn = [-n_up[0], -n_up[1], -n_up[2]];

        // Upper folded surface (4 tris)
        let vf = self.push_vert(foot, n_up, [0.5, 0.0]);
        let vc = self.push_vert(mid_c, n_up, [0.5, 0.5]);
        let vl = self.push_vert(mid_l, n_l, [0.0, 0.5]);
        let vr = self.push_vert(mid_r, n_r, [1.0, 0.5]);
        let vt = self.push_vert(tip, n_up, [0.5, 1.0]);
        self.push_tri(vf, vl, vc, attrs);
        self.push_tri(vf, vc, vr, attrs);
        self.push_tri(vc, vl, vt, attrs);
        self.push_tri(vc, vt, vr, attrs);

        // Lower underside surface (4 tris, slightly paler underside albedo)
        let col = attrs.col;
        let under_attrs = TriAttrs {
            col: [
                (col[0] * 1.18 + 0.04).min(0.95),
                (col[1] * 1.15 + 0.05).min(0.95),
                (col[2] * 1.12 + 0.03).min(0.95),
            ],
            ..attrs
        };
        let vf2 = self.push_vert(foot, n_dn, [0.5, 0.0]);
        let vc2 = self.push_vert(mid_c, n_dn, [0.5, 0.5]);
        let vl2 = self.push_vert(mid_l, n_dn, [0.0, 0.5]);
        let vr2 = self.push_vert(mid_r, n_dn, [1.0, 0.5]);
        let vt2 = self.push_vert(tip, n_dn, [0.5, 1.0]);
        self.push_tri(vf2, vc2, vl2, under_attrs);
        self.push_tri(vf2, vr2, vc2, under_attrs);
        self.push_tri(vc2, vt2, vl2, under_attrs);
        self.push_tri(vc2, vr2, vt2, under_attrs);
    }

    fn finish(self) -> SourceMesh {
        SourceMesh {
            positions: self.positions,
            normals: self.normals,
            uvs: self.uvs,
            indices: self.indices,
            has_uvs: true,
            tri_materials: self.tri_materials,
            tri_is_foliage: self.tri_is_foliage,
            tri_bones: self.tri_bones,
            tri_colors: self.tri_colors,
        }
    }
}

/// Procedural 3D modular pine shoot assembly (matching `packages/trees/src/closeShoots.ts`):
/// solid woody main shoot + lateral twigs + phyllotactic 3D isotropic needle fascicles (zero alpha cards).
/// `detail` controls needle stations (e.g. `detail = 24` => ~6,500 tris; `detail = 48` => ~14,000 tris).
pub fn generate_procedural_pine_shoot(detail: u32, seed: u64) -> SourceMesh {
    let mut b = FoliageBuilder::new();
    let bark_col = [0.22, 0.14, 0.09];
    let stations = detail.max(8) as usize;

    // Main shoot stem (~1.65 m bough spray rooted at local origin, growing along +Z with gentle upward lift)
    let stem_pts = [
        [0.0, 0.0, 0.0],
        [0.04, 0.06, 0.52],
        [-0.03, 0.14, 1.08],
        [0.02, 0.24, 1.62],
    ];
    let stem_rad = [0.036, 0.026, 0.018, 0.009];
    let bark_attrs = TriAttrs::wood(MAT_BARK, BONE_UNSKINNED, bark_col);
    b.add_closed_tube(&stem_pts, &stem_rad, 6, bark_attrs, seed);

    // 5 lateral sub-twigs branching left/right/upward for a lush 3D conifer bough silhouette
    let laterals: [([f32; 3], [f32; 3], f32); 5] = [
        ([0.02, 0.05, 0.42], [0.72, 0.22, 0.65], 0.85),
        ([0.01, 0.06, 0.50], [-0.74, 0.20, 0.64], 0.82),
        ([-0.01, 0.11, 0.88], [0.66, 0.28, 0.70], 0.74),
        ([-0.02, 0.12, 0.94], [-0.64, 0.30, 0.71], 0.72),
        ([0.00, 0.18, 1.24], [0.05, 0.46, 0.88], 0.56),
    ];

    let mut twigs: Vec<([f32; 3], [f32; 3], f32, usize)> = vec![(
        [0.0, 0.04, 0.25],
        norm3([0.01, 0.16, 0.98]),
        1.42,
        stations,
    )];

    for (ti, &(root, dir_raw, len)) in laterals.iter().enumerate() {
        let dir = norm3(dir_raw);
        let p1 = [
            root[0] + dir[0] * len * 0.52,
            root[1] + dir[1] * len * 0.52 + 0.03,
            root[2] + dir[2] * len * 0.52,
        ];
        let p2 = [
            root[0] + dir[0] * len,
            root[1] + dir[1] * len + 0.08,
            root[2] + dir[2] * len,
        ];
        b.add_closed_tube(
            &[root, p1, p2],
            &[0.018, 0.012, 0.006],
            5,
            bark_attrs,
            seed ^ ((ti as u64 + 1) * 97),
        );
        twigs.push((root, dir, len, (stations * 2 / 3).max(6)));
    }

    // Populate spiral 3D needle fascicles around every twig (isotropic 3D normal distribution!)
    let golden = 2.399_963_2f32;
    for (ti, &(root, axis, len, n_st)) in twigs.iter().enumerate() {
        let (d, side, up) = basis_from_dir(axis);
        for j in 0..n_st {
            let k = seed
                .wrapping_add((ti as u64) * 4099)
                .wrapping_add((j as u64) * 131);
            let u = (j as f32 + 0.15 + 0.7 * hash01_u64(k, 1)) / (n_st as f32);
            let t = 0.08 + 0.90 * u;
            let foot = [
                root[0] + d[0] * (len * t),
                root[1] + d[1] * (len * t) + 0.04 * t * t,
                root[2] + d[2] * (len * t),
            ];
            let spin = (j as f32) * golden + (hash01_u64(k, 2) - 0.5) * 0.75;
            for member in 0..3 {
                let mk = k.wrapping_add((member as u64) * 37 + 17);
                let ang = spin + (member as f32 - 1.0) * 0.65 + (hash01_u64(mk, 3) - 0.5) * 0.35;
                let pitch = 0.38 + (1.0 - u) * 0.72 + 0.28 * hash01_u64(mk, 4);
                let radial = [
                    side[0] * ang.cos() + up[0] * ang.sin(),
                    side[1] * ang.cos() + up[1] * ang.sin(),
                    side[2] * ang.cos() + up[2] * ang.sin(),
                ];
                let ndir = norm3([
                    d[0] * pitch.cos() + radial[0] * pitch.sin(),
                    d[1] * pitch.cos() + radial[1] * pitch.sin(),
                    d[2] * pitch.cos() + radial[2] * pitch.sin(),
                ]);
                let (_, n_s0, n_u0) = basis_from_dir(ndir);
                let roll = hash01_u64(mk, 5) * std::f32::consts::TAU;
                let n_side = [
                    n_s0[0] * roll.cos() + n_u0[0] * roll.sin(),
                    n_s0[1] * roll.cos() + n_u0[1] * roll.sin(),
                    n_s0[2] * roll.cos() + n_u0[2] * roll.sin(),
                ];
                let n_up = norm3(cross3p(n_side, ndir));
                let n_len = (0.20 + 0.10 * hash01_u64(mk, 6)) * (1.0 - 0.18 * u * u);
                let n_w = 0.018 + 0.008 * hash01_u64(mk, 7);
                let bow = 0.06 + 0.10 * hash01_u64(mk, 8);
                let fresh = 0.15 + 0.55 * u + 0.3 * hash01_u64(mk, 9);
                let col = [
                    0.075 + 0.055 * fresh,
                    0.185 + 0.095 * fresh,
                    0.052 + 0.025 * fresh,
                ];
                b.add_needle_3d(
                    BladeFrame {
                        foot,
                        dir: ndir,
                        across: n_side,
                        normal: n_up,
                    },
                    n_len,
                    n_w,
                    bow,
                    TriAttrs::foliage(MAT_PINE_NEEDLE, BONE_UNSKINNED, col),
                );
            }
        }
    }
    b.finish()
}

/// Procedural 3D modular broadleaf bough assembly:
/// - `weeping == false`: horizontal shelving pads (flat-spreading leaves -> oblate SGGX `sigmaVert < 0.72`).
/// - `weeping == true`: hanging curtain sprays (vertically drooping blades -> prolate SGGX `sigmaVert > 1.25`).
pub fn generate_procedural_broadleaf_bough(detail: u32, seed: u64, weeping: bool) -> SourceMesh {
    let mut b = FoliageBuilder::new();
    let bark_col = [0.26, 0.21, 0.16];
    let n_leaves = (detail.max(8) as usize) * 8;
    let mat = if weeping { MAT_WEEPING_LEAF } else { MAT_BROADLEAF };

    let bark_attrs = TriAttrs::wood(MAT_BARK, BONE_UNSKINNED, bark_col);

    if !weeping {
        let main_pts = [
            [0.0, 0.0, 0.0],
            [0.05, 0.04, 0.58],
            [-0.04, 0.08, 1.18],
            [0.02, 0.06, 1.72],
        ];
        b.add_closed_tube(
            &main_pts,
            &[0.034, 0.024, 0.015, 0.008],
            6,
            bark_attrs,
            seed,
        );
        let forks: [([f32; 3], [f32; 3]); 4] = [
            ([0.04, 0.03, 0.48], [0.85, 0.08, 1.05]),
            ([0.03, 0.04, 0.54], [-0.82, 0.09, 1.08]),
            ([-0.02, 0.07, 1.02], [0.68, 0.10, 1.56]),
            ([-0.03, 0.07, 1.06], [-0.66, 0.11, 1.54]),
        ];
        for (fi, &(a, c)) in forks.iter().enumerate() {
            let mid = [0.5 * (a[0] + c[0]), 0.5 * (a[1] + c[1]) + 0.02, 0.5 * (a[2] + c[2])];
            b.add_closed_tube(
                &[a, mid, c],
                &[0.018, 0.012, 0.006],
                5,
                bark_attrs,
                seed ^ ((fi as u64 + 11) * 193),
            );
        }

        // Shelving 3D leaf blades oriented predominantly horizontally (normals close to +Y -> oblate SGGX!)
        for i in 0..n_leaves {
            let k = seed.wrapping_add(i as u64 * 179 + 53);
            let u = hash01_u64(k, 1);
            let v = hash01_u64(k, 2);
            let angle = v * std::f32::consts::TAU;
            let r = (0.15 + 0.85 * u.sqrt()) * 0.92;
            let foot = [
                angle.cos() * r * 1.05,
                0.03 + (hash01_u64(k, 3) - 0.5) * 0.34,
                0.28 + (angle.sin() * 0.5 + 0.5) * 1.48 * (0.45 + 0.55 * u),
            ];
            let heading = angle + (hash01_u64(k, 4) - 0.5) * 1.1;
            let tilt_y = (hash01_u64(k, 5) - 0.42) * 0.24;
            let shoot = norm3([heading.cos(), tilt_y, heading.sin()]);
            let across_raw = norm3([-shoot[2], (hash01_u64(k, 6) - 0.5) * 0.22, shoot[0]]);
            let mut normal = norm3(cross3p(across_raw, shoot));
            if normal[1] < 0.0 {
                normal = [-normal[0], -normal[1], -normal[2]];
            }
            let len = 0.22 + 0.14 * hash01_u64(k, 7);
            let hw = len * (0.42 + 0.14 * hash01_u64(k, 8));
            let sun_v = hash01_u64(k, 9);
            let col = [
                0.10 + 0.08 * sun_v,
                0.24 + 0.11 * sun_v,
                0.045 + 0.03 * sun_v,
            ];
            b.add_leaf_blade_3d(
                BladeFrame {
                    foot,
                    dir: shoot,
                    across: across_raw,
                    normal,
                },
                len,
                hw,
                0.15,
                TriAttrs::foliage(mat, BONE_UNSKINNED, col),
            );
        }
    } else {
        // Weeping willow/birch curtain spray (~0.85 m wide x ~2.1 m vertical drape -> prolate SGGX!)
        let arch_pts = [
            [0.0, 0.0, 0.0],
            [0.04, 0.16, 0.32],
            [0.02, 0.05, 0.64],
            [0.0, -0.35, 0.78],
        ];
        b.add_closed_tube(
            &arch_pts,
            &[0.028, 0.020, 0.012, 0.006],
            5,
            bark_attrs,
            seed,
        );
        let whips = 5usize;
        let leaves_per_whip = (n_leaves / whips).max(10);
        for w in 0..whips {
            let wk = seed.wrapping_add(w as u64 * 701 + 13);
            let ang = (w as f32 / whips as f32) * std::f32::consts::TAU + hash01_u64(wk, 1) * 0.5;
            let rad = 0.16 + 0.28 * hash01_u64(wk, 2);
            let top = [ang.cos() * rad, 0.02 - 0.12 * hash01_u64(wk, 3), 0.35 + ang.sin() * rad];
            let drape = 1.45 + 0.55 * hash01_u64(wk, 4);
            let mid = [top[0] * 1.08, top[1] - drape * 0.5, top[2] + 0.05];
            let bot = [top[0] * 1.02, top[1] - drape, top[2] + 0.02];
            b.add_closed_tube(
                &[top, mid, bot],
                &[0.008, 0.005, 0.003],
                4,
                bark_attrs,
                wk,
            );
            for j in 0..leaves_per_whip {
                let lk = wk.wrapping_add(j as u64 * 43 + 7);
                let t = (j as f32 + 0.2 + 0.6 * hash01_u64(lk, 1)) / leaves_per_whip as f32;
                let foot = [
                    lerp(top[0], bot[0], t) + (hash01_u64(lk, 2) - 0.5) * 0.06,
                    top[1] - drape * t,
                    lerp(top[2], bot[2], t) + (hash01_u64(lk, 3) - 0.5) * 0.06,
                ];
                let phi = (j as f32) * 2.399_963_2 + hash01_u64(lk, 4) * 0.6;
                let shoot = norm3([phi.cos() * 0.24, -0.95, phi.sin() * 0.24]);
                let normal = norm3([phi.cos(), 0.08 * (hash01_u64(lk, 5) - 0.5), phi.sin()]);
                let across = norm3(cross3p(shoot, normal));
                let len = 0.24 + 0.12 * hash01_u64(lk, 6);
                let hw = len * 0.24;
                let fresh = hash01_u64(lk, 7);
                let col = [
                    0.14 + 0.08 * fresh,
                    0.30 + 0.10 * fresh,
                    0.075 + 0.03 * fresh,
                ];
                b.add_leaf_blade_3d(
                    BladeFrame {
                        foot,
                        dir: shoot,
                        across,
                        normal,
                    },
                    len,
                    hw,
                    0.85,
                    TriAttrs::foliage(mat, BONE_UNSKINNED, col),
                );
            }
        }
    }

    b.finish()
}

/// Procedural watertight skinned hero tree trunk + buttress flare + 12 primary/secondary scaffold boughs.
/// Bound to a 16-bone hierarchical rig (`bones 0..3`: trunk segments, `bones 4..15`: scaffold limbs)
/// matching the exact `TreeBoneRig` topology in `packages/trees/src/skeletonRig.ts`.
pub fn generate_procedural_tree_trunk(subdiv: u32, seed: u64) -> SourceMesh {
    let mut b = FoliageBuilder::new();
    let bark_col = [0.21, 0.15, 0.11];
    let sides = subdiv.clamp(8, 24) as usize;
    let segs_per_bone = (subdiv / 4).clamp(3, 8) as usize;

    let trunk_knots: [([f32; 3], f32); 5] = [
        ([0.0, -0.18, 0.0], 0.54),
        ([0.08, 2.2, 0.04], 0.36),
        ([-0.06, 4.6, 0.10], 0.27),
        ([0.05, 7.0, -0.05], 0.18),
        ([0.0, 9.2, 0.0], 0.07),
    ];

    for seg in 0..4 {
        let (p0, r0) = trunk_knots[seg];
        let (p1, r1) = trunk_knots[seg + 1];
        let mut pts = Vec::with_capacity(segs_per_bone + 2);
        let mut rads = Vec::with_capacity(segs_per_bone + 2);
        // Extend an overlapping socket collar slightly below upper trunk segment hinges
        // so rigid SO(3) bone rotation never reveals an air gap on the tension side of a gust.
        if seg > 0 {
            let dir = norm3([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]]);
            let lap = r0 * 0.45;
            pts.push([p0[0] - dir[0] * lap, p0[1] - dir[1] * lap, p0[2] - dir[2] * lap]);
            rads.push(r0 * 0.96);
        }
        for k in 0..=segs_per_bone {
            let t = k as f32 / segs_per_bone as f32;
            let p = [
                lerp(p0[0], p1[0], t),
                lerp(p0[1], p1[1], t),
                lerp(p0[2], p1[2], t),
            ];
            let flare = if seg == 0 {
                1.0 + 0.42 * (1.0 - t).powi(3)
            } else {
                1.0
            };
            pts.push(p);
            rads.push(lerp(r0, r1, t) * flare);
        }
        b.add_closed_tube(
            &pts,
            &rads,
            sides,
            TriAttrs::wood(MAT_BARK, seg as u16, bark_col),
            seed.wrapping_add(seg as u64 * 17),
        );
    }

    for bi in 0..12usize {
        let tier = bi / 4;
        let in_tier = bi % 4;
        let k = seed.wrapping_add(bi as u64 * 313 + 71);
        let az = (in_tier as f32 / 4.0) * std::f32::consts::TAU
            + (tier as f32) * 0.78
            + (hash01_u64(k, 1) - 0.5) * 0.35;
        let y_base = 4.1 + (tier as f32) * 1.9 + (hash01_u64(k, 2) - 0.5) * 0.35;
        let reach = (3.4 - (tier as f32) * 0.72) * (0.88 + 0.24 * hash01_u64(k, 3));
        let lift = 0.75 + (tier as f32) * 0.55 + 0.35 * hash01_u64(k, 4);
        let r_start = (0.16 - (tier as f32) * 0.032).max(0.06);
        let r_end = 0.025;

        let base = [az.cos() * 0.10, y_base, az.sin() * 0.10];
        let mut pts = Vec::with_capacity(5);
        let mut rads = Vec::with_capacity(5);
        for s in 0..=4 {
            let t = s as f32 / 4.0;
            let bend_up = lift * t + 0.28 * (t * std::f32::consts::PI).sin();
            pts.push([
                base[0] + az.cos() * reach * t,
                base[1] + bend_up,
                base[2] + az.sin() * reach * t,
            ]);
            rads.push(lerp(r_start, r_end, t));
        }
        b.add_closed_tube(
            &pts,
            &rads,
            (sides * 2 / 3).max(6),
            TriAttrs::wood(MAT_BARK, (4 + bi) as u16, bark_col),
            k,
        );
    }

    b.finish()
}
