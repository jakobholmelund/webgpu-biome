// Conservative 4x4x4 SGGX VoxelBrick builder & hierarchical brick reducer for foliage DAGs.
// Uses exact 13-axis AABB-triangle SAT intersection so thin needles and grazing leaf blades
// never drop out, and fits SGGX microflake `sigmaVert` + per-octant macro normals directly
// from the underlying triangle normal second-moment tensor.

use std::collections::BTreeMap;

use crate::format::{
    SGGX_FLASH_MAX, SGGX_GLOSS_MAX, SGGX_GLOSS_MIN, SGGX_SIGMA_MAX, SGGX_SIGMA_MIN, VoxelBrick,
    pack_oct_normal_8, pack_rgba8,
};

#[derive(Clone, Debug)]
pub struct FoliageTriangle {
    pub p0: [f32; 3],
    pub p1: [f32; 3],
    pub p2: [f32; 3],
    pub normal: [f32; 3],
    pub area: f32,
    pub albedo: [f32; 3],
    pub material_id: u16,
}

#[derive(Clone, Debug)]
pub struct BuiltVoxelBrick {
    pub brick: VoxelBrick,
    pub cull_sphere: [f32; 4],
    pub occupied_count: u8,
    pub sigma_vert: f32,
    pub density: f32,
    pub gloss: f32,
    pub underside_flash: f32,
    pub transmittance: f32,
    pub material_id: u16,
    /// Preserved physical moments for exact hierarchical brick-to-brick merging.
    pub total_area: f32,
    pub moment_diag: [f32; 3], // area-weighted sum of (nx^2, ny^2, nz^2)
    pub sum_albedo: [f32; 3],  // area-weighted sum of albedo RGB
    pub sum_tint: [f32; 3],    // area-weighted sum of seasonal tint RGB
    pub avg_normal: [f32; 3],  // brick-wide outward-consistent macro normal
    pub octant_crown_ao: [f32; 8], // macro crown sky visibility (0..1) per octant
}

#[inline]
fn sub3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline]
fn cross3(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

#[inline]
fn dot3(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

#[inline]
fn normalize3(v: [f32; 3], fallback: [f32; 3]) -> [f32; 3] {
    let l = dot3(v, v).sqrt();
    if l > 1e-8 && l.is_finite() {
        [v[0] / l, v[1] / l, v[2] / l]
    } else {
        fallback
    }
}

/// Exact 13-axis Separating Axis Theorem (Akenine-Moller) triangle-AABB overlap test.
/// Guarantees zero missed sliver needles or grazing blades during 4x4x4 voxelization.
pub fn tri_intersects_aabb(
    p0: [f32; 3],
    p1: [f32; 3],
    p2: [f32; 3],
    box_center: [f32; 3],
    half_ext: [f32; 3],
) -> bool {
    let v0 = sub3(p0, box_center);
    let v1 = sub3(p1, box_center);
    let v2 = sub3(p2, box_center);

    // 1. 3 box face axes (X, Y, Z)
    for k in 0..3 {
        let lo = v0[k].min(v1[k]).min(v2[k]);
        let hi = v0[k].max(v1[k]).max(v2[k]);
        if lo > half_ext[k] || hi < -half_ext[k] {
            return false;
        }
    }

    let e0 = sub3(v1, v0);
    let e1 = sub3(v2, v1);
    let e2 = sub3(v0, v2);

    // 2. 9 edge x box-axis cross products
    let edges = [e0, e1, e2];
    for e in edges {
        // Axis = (1,0,0) x e = (0, -e.z, e.y)
        let p0a = -e[2] * v0[1] + e[1] * v0[2];
        let p1a = -e[2] * v1[1] + e[1] * v1[2];
        let p2a = -e[2] * v2[1] + e[1] * v2[2];
        let r = e[2].abs() * half_ext[1] + e[1].abs() * half_ext[2];
        if p0a.min(p1a).min(p2a) > r || p0a.max(p1a).max(p2a) < -r {
            return false;
        }

        // Axis = (0,1,0) x e = (e.z, 0, -e.x)
        let p0b = e[2] * v0[0] - e[0] * v0[2];
        let p1b = e[2] * v1[0] - e[0] * v1[2];
        let p2b = e[2] * v2[0] - e[0] * v2[2];
        let rb = e[2].abs() * half_ext[0] + e[0].abs() * half_ext[2];
        if p0b.min(p1b).min(p2b) > rb || p0b.max(p1b).max(p2b) < -rb {
            return false;
        }

        // Axis = (0,0,1) x e = (-e.y, e.x, 0)
        let p0c = -e[1] * v0[0] + e[0] * v0[1];
        let p1c = -e[1] * v1[0] + e[0] * v1[1];
        let p2c = -e[1] * v2[0] + e[0] * v2[1];
        let rc = e[1].abs() * half_ext[0] + e[0].abs() * half_ext[1];
        if p0c.min(p1c).min(p2c) > rc || p0c.max(p1c).max(p2c) < -rc {
            return false;
        }
    }

    // 3. Triangle plane normal axis
    let n = cross3(e0, e1);
    let d = dot3(n, v0);
    let r_plane = n[0].abs() * half_ext[0] + n[1].abs() * half_ext[1] + n[2].abs() * half_ext[2];
    d.abs() <= r_plane + 1e-6
}

/// Fit symmetric SGGX `sigmaVert` (`0.40..1.70`) from area-weighted normal second-moment diagonal
/// `(sum a*nx^2, sum a*ny^2, sum a*nz^2)`.
/// - Oblate horizontal shelving pads (`ny^2 >> nx^2, nz^2`): `sigmaVert ~ 0.40..0.72`
/// - Isotropic 3D needle tufts (`nx^2 ~ ny^2 ~ nz^2`): `sigmaVert ~ 0.90..1.10`
/// - Prolate weeping curtains (`nx^2, nz^2 >> ny^2`): `sigmaVert ~ 1.28..1.70`
#[inline]
pub fn fit_sggx_sigma_vert(moment_diag: [f32; 3], total_area: f32) -> f32 {
    if total_area <= 1e-10 {
        return 1.0;
    }
    let inv = 1.0 / total_area;
    let mx = (moment_diag[0] * inv).max(0.0);
    let my = (moment_diag[1] * inv).max(0.0);
    let mz = (moment_diag[2] * inv).max(0.0);
    let v_xz = 0.5 * (mx + mz);
    let v_y = my;
    let eps = 0.015;
    ((v_xz + eps) / (v_y + eps)).sqrt().clamp(SGGX_SIGMA_MIN, SGGX_SIGMA_MAX)
}

/// Compute per-octant volumetric self-shadowing AO inside the 4x4x4 occupancy mask,
/// modulated by optional macro crown sky-visibility per octant (`oct_crown_ao` in `0..1`).
/// Cells on the exterior/upper canopy receive high AO (~0.85..1.0), while interior
/// cells surrounded by occupied neighbors or shaded from above darken realistically (~0.18..0.65).
fn compute_octant_ao(occ: u64, oct_crown_ao: Option<&[f32; 8]>) -> [u32; 2] {
    let is_occ = |x: i32, y: i32, z: i32| -> bool {
        if !(0..4).contains(&x) || !(0..4).contains(&y) || !(0..4).contains(&z) {
            return false;
        }
        let bit = (x as u32) + ((y as u32) << 2) + ((z as u32) << 4);
        ((occ >> bit) & 1) != 0
    };

    let mut oct_ao = [0.75f32; 8];
    for oz in 0..2 {
        for oy in 0..2 {
            for ox in 0..2 {
                let oct = ox | (oy << 1) | (oz << 2);
                let mut sum = 0.0f32;
                let mut cnt = 0.0f32;
                for dz in 0..2 {
                    for dy in 0..2 {
                        for dx in 0..2 {
                            let x = (ox * 2 + dx) as i32;
                            let y = (oy * 2 + dy) as i32;
                            let z = (oz * 2 + dz) as i32;
                            if !is_occ(x, y, z) {
                                continue;
                            }
                            let mut blocked = 0.0f32;
                            // 6 direct neighbors; upper +Y neighbor carries higher sky-occlusion weight
                            if is_occ(x + 1, y, z) { blocked += 0.8; }
                            if is_occ(x - 1, y, z) { blocked += 0.8; }
                            if is_occ(x, y + 1, z) { blocked += 1.8; }
                            if is_occ(x, y - 1, z) { blocked += 0.4; }
                            if is_occ(x, y, z + 1) { blocked += 0.8; }
                            if is_occ(x, y, z - 1) { blocked += 0.8; }
                            if is_occ(x, y + 2, z) { blocked += 0.6; }
                            let height_lift = (y as f32 / 3.0) * 0.18;
                            let cell_ao = (1.0 - (blocked / 6.0) * 0.62 + height_lift).clamp(0.28, 1.0);
                            sum += cell_ao;
                            cnt += 1.0;
                        }
                    }
                }
                if cnt > 0.0 {
                    let local_ao = sum / cnt;
                    oct_ao[oct] = if let Some(crown_ao) = oct_crown_ao {
                        (local_ao * 0.30 + crown_ao[oct].clamp(0.0, 1.0) * 0.70).clamp(0.24, 1.0)
                    } else {
                        local_ao
                    };
                }
            }
        }
    }

    let mut packed = [0u32; 2];
    for oct in 0..8 {
        let q = (oct_ao[oct].clamp(0.0, 1.0) * 255.0).round() as u32;
        packed[oct >> 2] |= q << ((oct & 3) * 8);
    }
    packed
}

fn default_foliage_optics(material_id: u16, sigma_vert: f32) -> (f32, f32, f32, [f32; 3]) {
    // Returns (gloss, underside_flash, transmittance, seasonal_tint)
    match material_id {
        2 => {
            // Pine/conifer needles: moderate cuticle wax, low underside flash, moderate light transmission
            (0.14f32.clamp(SGGX_GLOSS_MIN, SGGX_GLOSS_MAX), 0.05, 0.34, [0.16, 0.25, 0.08])
        }
        4 => {
            // Weeping curtains: slender hanging blades catch bright pale-silver flashes in gusts
            (0.20, 0.36, 0.56, [0.34, 0.42, 0.14])
        }
        5 => {
            // Palm fronds: waxy glossy pinnate/fan leaflets with moderate translucency
            (0.24, 0.14, 0.42, [0.42, 0.56, 0.16])
        }
        _ => {
            // Broadleaf pads: glossy cuticle, wind-flipped silver-pale underside flash, warm autumn tint
            let flash = (0.14 + 0.22 * ((sigma_vert - 0.5).max(0.0))).clamp(0.08, SGGX_FLASH_MAX);
            (0.22, flash, 0.48, [0.58, 0.44, 0.12])
        }
    }
}

fn compute_occupied_cull_sphere(origin: [f32; 3], step: f32, occ: u64) -> [f32; 4] {
    let mut bmin = [f32::INFINITY; 3];
    let mut bmax = [f32::NEG_INFINITY; 3];
    for z in 0..4 {
        for y in 0..4 {
            for x in 0..4 {
                let bit = x + (y << 2) + (z << 4);
                if ((occ >> bit) & 1) == 0 {
                    continue;
                }
                let px0 = origin[0] + (x as f32) * step;
                let py0 = origin[1] + (y as f32) * step;
                let pz0 = origin[2] + (z as f32) * step;
                bmin[0] = bmin[0].min(px0);
                bmin[1] = bmin[1].min(py0);
                bmin[2] = bmin[2].min(pz0);
                bmax[0] = bmax[0].max(px0 + step);
                bmax[1] = bmax[1].max(py0 + step);
                bmax[2] = bmax[2].max(pz0 + step);
            }
        }
    }
    let c = [
        0.5 * (bmin[0] + bmax[0]),
        0.5 * (bmin[1] + bmax[1]),
        0.5 * (bmin[2] + bmax[2]),
    ];
    let hx = 0.5 * (bmax[0] - bmin[0]);
    let hy = 0.5 * (bmax[1] - bmin[1]);
    let hz = 0.5 * (bmax[2] - bmin[2]);
    let r = (hx * hx + hy * hy + hz * hz).sqrt() * (1.0 + 1e-4) + 1e-5;
    [c[0], c[1], c[2], r]
}

/// Conservatively voxelize a set of foliage triangles into a `4x4x4` SGGX `VoxelBrick`.
/// Every triangle is tested against every candidate cell via exact 13-axis SAT overlap.
pub fn voxelize_triangles_into_brick(tris: &[FoliageTriangle]) -> Option<BuiltVoxelBrick> {
    voxelize_triangles_into_brick_ex(tris, None, None)
}

/// Extended conservative `4x4x4` SGGX voxelizer accepting optional per-triangle macro crown AO
/// (`0..1`, e.g. from Cambium `LightVolume`/`tw.sky`) and authored outward macro normals (`lobeN`).
pub fn voxelize_triangles_into_brick_ex(
    tris: &[FoliageTriangle],
    tri_crown_ao: Option<&[f32]>,
    tri_macro_normals: Option<&[[f32; 3]]>,
) -> Option<BuiltVoxelBrick> {
    if tris.is_empty() {
        return None;
    }

    let mut bmin = [f32::INFINITY; 3];
    let mut bmax = [f32::NEG_INFINITY; 3];
    for t in tris {
        for p in [t.p0, t.p1, t.p2] {
            for k in 0..3 {
                bmin[k] = bmin[k].min(p[k]);
                bmax[k] = bmax[k].max(p[k]);
            }
        }
    }
    let ext = [
        (bmax[0] - bmin[0]).max(1e-5),
        (bmax[1] - bmin[1]).max(1e-5),
        (bmax[2] - bmin[2]).max(1e-5),
    ];
    // Cube brick centered on the triangle AABB with small 1% pad so boundary triangles land strictly inside [0, 4]^3
    let max_ext = ext[0].max(ext[1]).max(ext[2]) * 1.02;
    let step = (max_ext * 0.25).max(1e-5);
    let brick_size = step * 4.0;
    let center = [
        0.5 * (bmin[0] + bmax[0]),
        0.5 * (bmin[1] + bmax[1]),
        0.5 * (bmin[2] + bmax[2]),
    ];
    let origin = [
        center[0] - brick_size * 0.5,
        center[1] - brick_size * 0.5,
        center[2] - brick_size * 0.5,
    ];
    let half_ext = [step * 0.505; 3];

    let mut occ: u64 = 0;
    let mut total_area = 0.0f32;
    let mut moment_diag = [0.0f32; 3];
    let mut sum_albedo = [0.0f32; 3];
    let mut oct_norm_acc = [[0.0f32; 3]; 8];
    let mut oct_luma_acc = [0.0f32; 8];
    let mut oct_ao_acc = [0.0f32; 8];
    let mut oct_area_acc = [0.0f32; 8];
    let mut mat_area: BTreeMap<u16, f32> = BTreeMap::new();
    let has_crown_ao = tri_crown_ao.is_some_and(|s| s.len() == tris.len());
    let has_macro_n = tri_macro_normals.is_some_and(|s| s.len() == tris.len());

    for (ti, t) in tris.iter().enumerate() {
        let area = t.area.max(1e-8);
        let n = normalize3(t.normal, [0.0, 1.0, 0.0]);
        let tri_ao = if has_crown_ao {
            tri_crown_ao.unwrap()[ti].clamp(0.05, 1.0)
        } else {
            1.0
        };
        let authored_outward = if has_macro_n {
            Some(normalize3(tri_macro_normals.unwrap()[ti], [0.0, 1.0, 0.0]))
        } else {
            None
        };
        total_area += area;
        moment_diag[0] += area * n[0] * n[0];
        moment_diag[1] += area * n[1] * n[1];
        moment_diag[2] += area * n[2] * n[2];
        sum_albedo[0] += area * t.albedo[0];
        sum_albedo[1] += area * t.albedo[1];
        sum_albedo[2] += area * t.albedo[2];
        *mat_area.entry(t.material_id).or_insert(0.0) += area;

        // Candidate grid range for this triangle
        let tmin = [
            t.p0[0].min(t.p1[0]).min(t.p2[0]),
            t.p0[1].min(t.p1[1]).min(t.p2[1]),
            t.p0[2].min(t.p1[2]).min(t.p2[2]),
        ];
        let tmax = [
            t.p0[0].max(t.p1[0]).max(t.p2[0]),
            t.p0[1].max(t.p1[1]).max(t.p2[1]),
            t.p0[2].max(t.p1[2]).max(t.p2[2]),
        ];
        let x0 = (((tmin[0] - origin[0]) / step).floor() as i32).clamp(0, 3) as usize;
        let x1 = (((tmax[0] - origin[0]) / step).floor() as i32).clamp(0, 3) as usize;
        let y0 = (((tmin[1] - origin[1]) / step).floor() as i32).clamp(0, 3) as usize;
        let y1 = (((tmax[1] - origin[1]) / step).floor() as i32).clamp(0, 3) as usize;
        let z0 = (((tmin[2] - origin[2]) / step).floor() as i32).clamp(0, 3) as usize;
        let z1 = (((tmax[2] - origin[2]) / step).floor() as i32).clamp(0, 3) as usize;

        let mut hit_any = false;
        for z in z0..=z1 {
            for y in y0..=y1 {
                for x in x0..=x1 {
                    let cell_c = [
                        origin[0] + (x as f32 + 0.5) * step,
                        origin[1] + (y as f32 + 0.5) * step,
                        origin[2] + (z as f32 + 0.5) * step,
                    ];
                    if tri_intersects_aabb(t.p0, t.p1, t.p2, cell_c, half_ext) {
                        let bit = x + (y << 2) + (z << 4);
                        occ |= 1u64 << bit;
                        hit_any = true;

                        let oct = (x >> 1) | ((y >> 1) << 1) | ((z >> 1) << 2);
                        let outward = authored_outward.unwrap_or_else(|| {
                            normalize3(
                                [
                                    cell_c[0] - center[0],
                                    cell_c[1] - center[1] + brick_size * 0.25,
                                    cell_c[2] - center[2],
                                ],
                                [0.0, 1.0, 0.0],
                            )
                        });
                        // Orient double-sided/back-facing leaf normals into outward crown hemisphere
                        let oriented_n = if dot3(n, outward) < 0.0 {
                            [-n[0], -n[1], -n[2]]
                        } else {
                            n
                        };
                        let blended_n = if let Some(mn) = authored_outward {
                            normalize3(
                                [
                                    oriented_n[0] * 0.35 + mn[0] * 0.65,
                                    oriented_n[1] * 0.35 + mn[1] * 0.65,
                                    oriented_n[2] * 0.35 + mn[2] * 0.65,
                                ],
                                mn,
                            )
                        } else {
                            oriented_n
                        };
                        let w = area;
                        oct_norm_acc[oct][0] += blended_n[0] * w;
                        oct_norm_acc[oct][1] += blended_n[1] * w;
                        oct_norm_acc[oct][2] += blended_n[2] * w;
                        let lum = 0.2126 * t.albedo[0] + 0.7152 * t.albedo[1] + 0.0722 * t.albedo[2];
                        oct_luma_acc[oct] += lum * w;
                        oct_ao_acc[oct] += tri_ao * w;
                        oct_area_acc[oct] += w;
                    }
                }
            }
        }
        // Fallback safety: always cover triangle centroid cell even for microscopic triangles
        if !hit_any {
            let cx = (t.p0[0] + t.p1[0] + t.p2[0]) / 3.0;
            let cy = (t.p0[1] + t.p1[1] + t.p2[1]) / 3.0;
            let cz = (t.p0[2] + t.p1[2] + t.p2[2]) / 3.0;
            let x = (((cx - origin[0]) / step).floor() as i32).clamp(0, 3) as usize;
            let y = (((cy - origin[1]) / step).floor() as i32).clamp(0, 3) as usize;
            let z = (((cz - origin[2]) / step).floor() as i32).clamp(0, 3) as usize;
            let bit = x + (y << 2) + (z << 4);
            occ |= 1u64 << bit;
        }
    }

    if occ == 0 {
        return None;
    }

    let dominant_mat = mat_area
        .iter()
        .max_by(|a, b| a.1.total_cmp(b.1))
        .map(|(&m, _)| m)
        .unwrap_or(2);

    let sigma_vert = fit_sggx_sigma_vert(moment_diag, total_area);
    let (gloss, underside_flash, transmittance, seasonal_tint) =
        default_foliage_optics(dominant_mat, sigma_vert);

    let inv_area = 1.0 / total_area.max(1e-10);
    let avg_albedo = [
        (sum_albedo[0] * inv_area).clamp(0.02, 0.98),
        (sum_albedo[1] * inv_area).clamp(0.02, 0.98),
        (sum_albedo[2] * inv_area).clamp(0.02, 0.98),
    ];
    let avg_luma = (0.2126 * avg_albedo[0] + 0.7152 * avg_albedo[1] + 0.0722 * avg_albedo[2]).max(1e-4);

    let occupied_count = occ.count_ones() as u8;
    // Optical density from total leaf surface area relative to occupied voxel cross-section
    let cell_face = step * step;
    let density = (total_area / (cell_face * (occupied_count as f32).max(1.0) * 1.4)).clamp(0.25, 1.0);

    let mut octant_normals = [0u32; 4];
    let mut octant_luma_var = [0u32; 2];
    let mut brick_norm_sum = [0.0f32; 3];
    for oct in 0..8 {
        let ox = (oct & 1) as f32 * 2.0 - 1.0;
        let oy = ((oct >> 1) & 1) as f32 * 2.0 - 1.0;
        let oz = ((oct >> 2) & 1) as f32 * 2.0 - 1.0;
        let radial_fallback = normalize3([ox * 0.55, oy * 0.55 + 0.65, oz * 0.55], [0.0, 1.0, 0.0]);
        let n_oct = if oct_area_acc[oct] > 1e-10 {
            let acc = oct_norm_acc[oct];
            let blended = [
                acc[0] + radial_fallback[0] * oct_area_acc[oct] * 0.22,
                acc[1] + radial_fallback[1] * oct_area_acc[oct] * 0.22,
                acc[2] + radial_fallback[2] * oct_area_acc[oct] * 0.22,
            ];
            normalize3(blended, radial_fallback)
        } else {
            radial_fallback
        };
        brick_norm_sum[0] += n_oct[0] * oct_area_acc[oct].max(1e-6);
        brick_norm_sum[1] += n_oct[1] * oct_area_acc[oct].max(1e-6);
        brick_norm_sum[2] += n_oct[2] * oct_area_acc[oct].max(1e-6);

        let p16 = pack_oct_normal_8(n_oct) as u32;
        if (oct & 1) == 0 {
            octant_normals[oct >> 1] |= p16;
        } else {
            octant_normals[oct >> 1] |= p16 << 16;
        }

        let oct_luma = if oct_area_acc[oct] > 1e-10 {
            oct_luma_acc[oct] / oct_area_acc[oct]
        } else {
            avg_luma
        };
        let bright = (oct_luma / avg_luma).clamp(0.65, 1.35);
        let q_bright = (((bright - 0.65) / 0.70).clamp(0.0, 1.0) * 15.0).round() as u32 & 0xF;
        // Upper/sunlit octants lean slightly warmer for natural crown tip variation
        let warmth = (0.25 + 0.45 * ((oct >> 1) & 1) as f32 + 0.15 * (oct & 1) as f32).clamp(0.0, 1.0);
        let q_warm = (warmth * 15.0).round() as u32 & 0xF;
        let byte_val = q_bright | (q_warm << 4);
        octant_luma_var[oct >> 2] |= byte_val << ((oct & 3) * 8);
    }

    let mut octant_crown_ao = [1.0f32; 8];
    for oct in 0..8 {
        if has_crown_ao && oct_area_acc[oct] > 1e-10 {
            octant_crown_ao[oct] = (oct_ao_acc[oct] / oct_area_acc[oct]).clamp(0.05, 1.0);
        }
    }
    let octant_ao = compute_octant_ao(occ, if has_crown_ao { Some(&octant_crown_ao) } else { None });
    let flash_norm = (underside_flash / SGGX_FLASH_MAX).clamp(0.0, 1.0);
    let brick = VoxelBrick {
        occupancy_lo: (occ & 0xFFFF_FFFF) as u32,
        occupancy_hi: ((occ >> 32) & 0xFFFF_FFFF) as u32,
        albedo_and_flash: pack_rgba8(avg_albedo[0], avg_albedo[1], avg_albedo[2], flash_norm),
        tint_and_transmittance: pack_rgba8(
            seasonal_tint[0],
            seasonal_tint[1],
            seasonal_tint[2],
            transmittance,
        ),
        origin_and_step: [origin[0], origin[1], origin[2], step],
        octant_normals,
        octant_ao,
        octant_luma_var,
    };

    let cull_sphere = compute_occupied_cull_sphere(origin, step, occ);
    let sum_tint = [
        seasonal_tint[0] * total_area,
        seasonal_tint[1] * total_area,
        seasonal_tint[2] * total_area,
    ];
    let avg_normal = normalize3(brick_norm_sum, [0.0, 1.0, 0.0]);

    Some(BuiltVoxelBrick {
        brick,
        cull_sphere,
        occupied_count,
        sigma_vert,
        density,
        gloss,
        underside_flash,
        transmittance,
        material_id: dominant_mat,
        total_area,
        moment_diag,
        sum_albedo,
        sum_tint,
        avg_normal,
        octant_crown_ao,
    })
}

/// Conservatively merge a group of child `4x4x4` `VoxelBrick`s into one coarse parent `4x4x4` `VoxelBrick`.
/// Every occupied child voxel box `[cmin, cmax]` marks ALL overlapping parent cells as occupied,
/// guaranteeing zero lost volume across coarse DAG levels while preserving exact SGGX moments!
pub fn merge_child_bricks_into_parent(children: &[&BuiltVoxelBrick]) -> Option<BuiltVoxelBrick> {
    if children.is_empty() {
        return None;
    }

    // Compute tight union AABB over ALL occupied child voxels.
    let mut bmin = [f32::INFINITY; 3];
    let mut bmax = [f32::NEG_INFINITY; 3];
    for ch in children {
        let o = ch.brick.origin_and_step;
        let st = o[3];
        let occ = ch.brick.occupancy();
        for z in 0..4 {
            for y in 0..4 {
                for x in 0..4 {
                    if ((occ >> (x + (y << 2) + (z << 4))) & 1) == 0 {
                        continue;
                    }
                    let px0 = o[0] + (x as f32) * st;
                    let py0 = o[1] + (y as f32) * st;
                    let pz0 = o[2] + (z as f32) * st;
                    bmin[0] = bmin[0].min(px0);
                    bmin[1] = bmin[1].min(py0);
                    bmin[2] = bmin[2].min(pz0);
                    bmax[0] = bmax[0].max(px0 + st);
                    bmax[1] = bmax[1].max(py0 + st);
                    bmax[2] = bmax[2].max(pz0 + st);
                }
            }
        }
    }
    if !bmin[0].is_finite() {
        return None;
    }

    let ext = [
        (bmax[0] - bmin[0]).max(1e-5),
        (bmax[1] - bmin[1]).max(1e-5),
        (bmax[2] - bmin[2]).max(1e-5),
    ];
    let max_ext = ext[0].max(ext[1]).max(ext[2]) * 1.01;
    let step = (max_ext * 0.25).max(1e-5);
    let brick_size = step * 4.0;
    let center = [
        0.5 * (bmin[0] + bmax[0]),
        0.5 * (bmin[1] + bmax[1]),
        0.5 * (bmin[2] + bmax[2]),
    ];
    let origin = [
        center[0] - brick_size * 0.5,
        center[1] - brick_size * 0.5,
        center[2] - brick_size * 0.5,
    ];

    let mut occ: u64 = 0;
    let mut total_area = 0.0f32;
    let mut moment_diag = [0.0f32; 3];
    let mut sum_albedo = [0.0f32; 3];
    let mut sum_tint = [0.0f32; 3];
    let mut sum_gloss = 0.0f32;
    let mut sum_flash = 0.0f32;
    let mut sum_trans = 0.0f32;
    let mut sum_dens = 0.0f32;
    let mut oct_norm_acc = [[0.0f32; 3]; 8];
    let mut oct_luma_acc = [0.0f32; 8];
    let mut oct_ao_acc = [0.0f32; 8];
    let mut oct_area_acc = [0.0f32; 8];
    let mut any_crown_ao = false;
    let mut mat_area: BTreeMap<u16, f32> = BTreeMap::new();

    for ch in children {
        let ch_area = ch.total_area.max(1e-8);
        total_area += ch_area;
        for k in 0..3 {
            moment_diag[k] += ch.moment_diag[k];
            sum_albedo[k] += ch.sum_albedo[k];
            sum_tint[k] += ch.sum_tint[k];
        }
        sum_gloss += ch.gloss * ch_area;
        sum_flash += ch.underside_flash * ch_area;
        sum_trans += ch.transmittance * ch_area;
        sum_dens += ch.density * ch_area;
        *mat_area.entry(ch.material_id).or_insert(0.0) += ch_area;

        let ch_albedo = [
            ch.sum_albedo[0] / ch_area,
            ch.sum_albedo[1] / ch_area,
            ch.sum_albedo[2] / ch_area,
        ];
        let ch_luma = 0.2126 * ch_albedo[0] + 0.7152 * ch_albedo[1] + 0.0722 * ch_albedo[2];

        let o = ch.brick.origin_and_step;
        let st = o[3];
        let ch_occ = ch.brick.occupancy();
        let per_vox_w = ch_area / (ch.occupied_count as f32).max(1.0);

        for cz in 0..4 {
            for cy in 0..4 {
                for cx in 0..4 {
                    if ((ch_occ >> (cx + (cy << 2) + (cz << 4))) & 1) == 0 {
                        continue;
                    }
                    let c_oct = (cx >> 1) | ((cy >> 1) << 1) | ((cz >> 1) << 2);
                    let cn = ch.brick.octant_normal(c_oct);
                    let c_ao = ch.octant_crown_ao[c_oct];
                    if c_ao < 0.999 {
                        any_crown_ao = true;
                    }

                    let vx0 = o[0] + (cx as f32) * st;
                    let vy0 = o[1] + (cy as f32) * st;
                    let vz0 = o[2] + (cz as f32) * st;
                    let vx1 = vx0 + st;
                    let vy1 = vy0 + st;
                    let vz1 = vz0 + st;

                    let px0 = (((vx0 - origin[0]) / step).floor() as i32).clamp(0, 3) as usize;
                    let px1 = (((vx1 - origin[0]) / step).floor() as i32).clamp(0, 3) as usize;
                    let py0 = (((vy0 - origin[1]) / step).floor() as i32).clamp(0, 3) as usize;
                    let py1 = (((vy1 - origin[1]) / step).floor() as i32).clamp(0, 3) as usize;
                    let pz0 = (((vz0 - origin[2]) / step).floor() as i32).clamp(0, 3) as usize;
                    let pz1 = (((vz1 - origin[2]) / step).floor() as i32).clamp(0, 3) as usize;

                    for pz in pz0..=pz1 {
                        for py in py0..=py1 {
                            for px in px0..=px1 {
                                let bit = px + (py << 2) + (pz << 4);
                                occ |= 1u64 << bit;
                                let p_oct = (px >> 1) | ((py >> 1) << 1) | ((pz >> 1) << 2);
                                oct_norm_acc[p_oct][0] += cn[0] * per_vox_w;
                                oct_norm_acc[p_oct][1] += cn[1] * per_vox_w;
                                oct_norm_acc[p_oct][2] += cn[2] * per_vox_w;
                                oct_luma_acc[p_oct] += ch_luma * per_vox_w;
                                oct_ao_acc[p_oct] += c_ao * per_vox_w;
                                oct_area_acc[p_oct] += per_vox_w;
                            }
                        }
                    }
                }
            }
        }
    }

    if occ == 0 {
        return None;
    }

    let inv_area = 1.0 / total_area.max(1e-10);
    let dominant_mat = mat_area
        .iter()
        .max_by(|a, b| a.1.total_cmp(b.1))
        .map(|(&m, _)| m)
        .unwrap_or(2);
    let sigma_vert = fit_sggx_sigma_vert(moment_diag, total_area);
    let gloss = (sum_gloss * inv_area).clamp(SGGX_GLOSS_MIN, SGGX_GLOSS_MAX);
    let underside_flash = (sum_flash * inv_area).clamp(0.0, SGGX_FLASH_MAX);
    let transmittance = (sum_trans * inv_area).clamp(0.05, 0.95);
    let density = (sum_dens * inv_area).clamp(0.25, 1.0);
    let avg_albedo = [
        (sum_albedo[0] * inv_area).clamp(0.02, 0.98),
        (sum_albedo[1] * inv_area).clamp(0.02, 0.98),
        (sum_albedo[2] * inv_area).clamp(0.02, 0.98),
    ];
    let avg_tint = [
        (sum_tint[0] * inv_area).clamp(0.02, 0.98),
        (sum_tint[1] * inv_area).clamp(0.02, 0.98),
        (sum_tint[2] * inv_area).clamp(0.02, 0.98),
    ];
    let avg_luma = (0.2126 * avg_albedo[0] + 0.7152 * avg_albedo[1] + 0.0722 * avg_albedo[2]).max(1e-4);

    let mut octant_normals = [0u32; 4];
    let mut octant_luma_var = [0u32; 2];
    let mut brick_norm_sum = [0.0f32; 3];
    for oct in 0..8 {
        let ox = (oct & 1) as f32 * 2.0 - 1.0;
        let oy = ((oct >> 1) & 1) as f32 * 2.0 - 1.0;
        let oz = ((oct >> 2) & 1) as f32 * 2.0 - 1.0;
        let radial_fallback = normalize3([ox * 0.55, oy * 0.55 + 0.65, oz * 0.55], [0.0, 1.0, 0.0]);
        let n_oct = if oct_area_acc[oct] > 1e-10 {
            normalize3(oct_norm_acc[oct], radial_fallback)
        } else {
            radial_fallback
        };
        brick_norm_sum[0] += n_oct[0] * oct_area_acc[oct].max(1e-6);
        brick_norm_sum[1] += n_oct[1] * oct_area_acc[oct].max(1e-6);
        brick_norm_sum[2] += n_oct[2] * oct_area_acc[oct].max(1e-6);

        let p16 = pack_oct_normal_8(n_oct) as u32;
        if (oct & 1) == 0 {
            octant_normals[oct >> 1] |= p16;
        } else {
            octant_normals[oct >> 1] |= p16 << 16;
        }

        let oct_luma = if oct_area_acc[oct] > 1e-10 {
            oct_luma_acc[oct] / oct_area_acc[oct]
        } else {
            avg_luma
        };
        let bright = (oct_luma / avg_luma).clamp(0.65, 1.35);
        let q_bright = (((bright - 0.65) / 0.70).clamp(0.0, 1.0) * 15.0).round() as u32 & 0xF;
        let warmth = (0.25 + 0.45 * ((oct >> 1) & 1) as f32 + 0.15 * (oct & 1) as f32).clamp(0.0, 1.0);
        let q_warm = (warmth * 15.0).round() as u32 & 0xF;
        octant_luma_var[oct >> 2] |= (q_bright | (q_warm << 4)) << ((oct & 3) * 8);
    }

    let mut octant_crown_ao = [1.0f32; 8];
    for oct in 0..8 {
        if any_crown_ao && oct_area_acc[oct] > 1e-10 {
            octant_crown_ao[oct] = (oct_ao_acc[oct] / oct_area_acc[oct]).clamp(0.05, 1.0);
        }
    }
    let octant_ao = compute_octant_ao(occ, if any_crown_ao { Some(&octant_crown_ao) } else { None });
    let occupied_count = occ.count_ones() as u8;
    let flash_norm = (underside_flash / SGGX_FLASH_MAX).clamp(0.0, 1.0);
    let brick = VoxelBrick {
        occupancy_lo: (occ & 0xFFFF_FFFF) as u32,
        occupancy_hi: ((occ >> 32) & 0xFFFF_FFFF) as u32,
        albedo_and_flash: pack_rgba8(avg_albedo[0], avg_albedo[1], avg_albedo[2], flash_norm),
        tint_and_transmittance: pack_rgba8(avg_tint[0], avg_tint[1], avg_tint[2], transmittance),
        origin_and_step: [origin[0], origin[1], origin[2], step],
        octant_normals,
        octant_ao,
        octant_luma_var,
    };

    let cull_sphere = compute_occupied_cull_sphere(origin, step, occ);
    Some(BuiltVoxelBrick {
        brick,
        cull_sphere,
        occupied_count,
        sigma_vert,
        density,
        gloss,
        underside_flash,
        transmittance,
        material_id: dominant_mat,
        total_area,
        moment_diag,
        sum_albedo,
        sum_tint,
        avg_normal: normalize3(brick_norm_sum, [0.0, 1.0, 0.0]),
        octant_crown_ao,
    })
}

struct SparseBrickAccum {
    occ: u64,
    total_area: f32,
    moment_diag: [f32; 3],
    sum_albedo: [f32; 3],
    oct_norm_acc: [[f32; 3]; 8],
    oct_luma_acc: [f32; 8],
    oct_ao_acc: [f32; 8],
    oct_area_acc: [f32; 8],
    mat_area: BTreeMap<u16, f32>,
}

impl SparseBrickAccum {
    fn new() -> Self {
        Self {
            occ: 0,
            total_area: 0.0,
            moment_diag: [0.0; 3],
            sum_albedo: [0.0; 3],
            oct_norm_acc: [[0.0; 3]; 8],
            oct_luma_acc: [0.0; 8],
            oct_ao_acc: [0.0; 8],
            oct_area_acc: [0.0; 8],
            mat_area: BTreeMap::new(),
        }
    }
}

/// Build strictly disjoint, uniform-step `4x4x4` SGGX leaf `VoxelBrick`s aligned on an integer
/// sparse voxel grid anchored at `grid_origin` with uniform voxel cell width `step`.
///
/// Unlike meshlet-AABB voxelization (which creates overlapping variable-step bricks), every brick
/// `(bx, by, bz)` covers the exact disjoint cube `[grid_origin + 4*step*(bx,by,bz) .. +4*step]`,
/// stamping every triangle centroid (plus edge midpoints for wide leaves/fronds) for 100% centroid
/// coverage without conservative-SAT silhouette bloat.
pub fn build_sparse_octree_leaf_bricks(
    tris: &[FoliageTriangle],
    tri_crown_ao: Option<&[f32]>,
    tri_macro_normals: Option<&[[f32; 3]]>,
    grid_origin: [f32; 3],
    step: f32,
) -> BTreeMap<(i32, i32, i32), BuiltVoxelBrick> {
    let mut accum: BTreeMap<(i32, i32, i32), SparseBrickAccum> = BTreeMap::new();
    if tris.is_empty() || step <= 1e-8 {
        return BTreeMap::new();
    }
    let inv_step = 1.0 / step;
    let has_crown_ao = tri_crown_ao.is_some_and(|s| s.len() == tris.len());
    let has_macro_n = tri_macro_normals.is_some_and(|s| s.len() == tris.len());

    for (ti, t) in tris.iter().enumerate() {
        let area = t.area.max(1e-8);
        let n = normalize3(t.normal, [0.0, 1.0, 0.0]);
        let tri_ao = if has_crown_ao {
            tri_crown_ao.unwrap()[ti].clamp(0.05, 1.0)
        } else {
            1.0
        };
        let authored_outward = if has_macro_n {
            Some(normalize3(tri_macro_normals.unwrap()[ti], [0.0, 1.0, 0.0]))
        } else {
            None
        };
        let oriented_n = if let Some(mn) = authored_outward {
            let on = if dot3(n, mn) < 0.0 { [-n[0], -n[1], -n[2]] } else { n };
            normalize3(
                [
                    on[0] * 0.35 + mn[0] * 0.65,
                    on[1] * 0.35 + mn[1] * 0.65,
                    on[2] * 0.35 + mn[2] * 0.65,
                ],
                mn,
            )
        } else {
            n
        };
        let lum = 0.2126 * t.albedo[0] + 0.7152 * t.albedo[1] + 0.0722 * t.albedo[2];

        let centroid = [
            (t.p0[0] + t.p1[0] + t.p2[0]) / 3.0,
            (t.p0[1] + t.p1[1] + t.p2[1]) / 3.0,
            (t.p0[2] + t.p1[2] + t.p2[2]) / 3.0,
        ];
        // Sample centroid always (guarantees 100% coverage in verify_foliage_voxel_cuts);
        // for long ribbons/fronds (> 0.75 * step), also stamp edge midpoints so thin fronds never stipple.
        let mut samples = [centroid; 4];
        let mut sample_count = 1usize;
        let e01 = sub3(t.p1, t.p0);
        let e12 = sub3(t.p2, t.p1);
        let e20 = sub3(t.p0, t.p2);
        let max_edge2 = dot3(e01, e01).max(dot3(e12, e12)).max(dot3(e20, e20));
        if max_edge2 > (step * 0.75) * (step * 0.75) {
            samples[1] = [
                0.5 * (t.p0[0] + t.p1[0]),
                0.5 * (t.p0[1] + t.p1[1]),
                0.5 * (t.p0[2] + t.p1[2]),
            ];
            samples[2] = [
                0.5 * (t.p1[0] + t.p2[0]),
                0.5 * (t.p1[1] + t.p2[1]),
                0.5 * (t.p1[2] + t.p2[2]),
            ];
            samples[3] = [
                0.5 * (t.p2[0] + t.p0[0]),
                0.5 * (t.p2[1] + t.p0[1]),
                0.5 * (t.p2[2] + t.p0[2]),
            ];
            sample_count = 4;
        }
        let sample_w = area / (sample_count as f32);

        for sp in &samples[..sample_count] {
            let gx = (((sp[0] - grid_origin[0]) * inv_step).floor() as i32).max(0);
            let gy = (((sp[1] - grid_origin[1]) * inv_step).floor() as i32).max(0);
            let gz = (((sp[2] - grid_origin[2]) * inv_step).floor() as i32).max(0);
            let bcoord = (gx.div_euclid(4), gy.div_euclid(4), gz.div_euclid(4));
            let lx = gx.rem_euclid(4) as usize;
            let ly = gy.rem_euclid(4) as usize;
            let lz = gz.rem_euclid(4) as usize;
            let bit = lx + (ly << 2) + (lz << 4);
            let oct = (lx >> 1) | ((ly >> 1) << 1) | ((lz >> 1) << 2);

            let entry = accum.entry(bcoord).or_insert_with(SparseBrickAccum::new);
            entry.occ |= 1u64 << bit;
            entry.total_area += sample_w;
            entry.moment_diag[0] += sample_w * n[0] * n[0];
            entry.moment_diag[1] += sample_w * n[1] * n[1];
            entry.moment_diag[2] += sample_w * n[2] * n[2];
            entry.sum_albedo[0] += sample_w * t.albedo[0];
            entry.sum_albedo[1] += sample_w * t.albedo[1];
            entry.sum_albedo[2] += sample_w * t.albedo[2];
            *entry.mat_area.entry(t.material_id).or_insert(0.0) += sample_w;
            entry.oct_norm_acc[oct][0] += oriented_n[0] * sample_w;
            entry.oct_norm_acc[oct][1] += oriented_n[1] * sample_w;
            entry.oct_norm_acc[oct][2] += oriented_n[2] * sample_w;
            entry.oct_luma_acc[oct] += lum * sample_w;
            entry.oct_ao_acc[oct] += tri_ao * sample_w;
            entry.oct_area_acc[oct] += sample_w;
        }
    }

    let mut out = BTreeMap::new();
    let cell_face = step * step;
    for (bcoord, acc) in accum {
        if acc.occ == 0 {
            continue;
        }
        let origin = [
            grid_origin[0] + (bcoord.0 * 4) as f32 * step,
            grid_origin[1] + (bcoord.1 * 4) as f32 * step,
            grid_origin[2] + (bcoord.2 * 4) as f32 * step,
        ];
        let dominant_mat = acc
            .mat_area
            .iter()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map(|(&m, _)| m)
            .unwrap_or(2);
        let sigma_vert = fit_sggx_sigma_vert(acc.moment_diag, acc.total_area);
        let (gloss, underside_flash, transmittance, seasonal_tint) =
            default_foliage_optics(dominant_mat, sigma_vert);
        let inv_area = 1.0 / acc.total_area.max(1e-10);
        let avg_albedo = [
            (acc.sum_albedo[0] * inv_area).clamp(0.02, 0.98),
            (acc.sum_albedo[1] * inv_area).clamp(0.02, 0.98),
            (acc.sum_albedo[2] * inv_area).clamp(0.02, 0.98),
        ];
        let avg_luma = (0.2126 * avg_albedo[0] + 0.7152 * avg_albedo[1] + 0.0722 * avg_albedo[2]).max(1e-4);
        let occupied_count = acc.occ.count_ones() as u8;
        let density = (acc.total_area / (cell_face * (occupied_count as f32).max(1.0) * 1.4)).clamp(0.25, 1.0);

        let mut octant_normals = [0u32; 4];
        let mut octant_luma_var = [0u32; 2];
        let mut brick_norm_sum = [0.0f32; 3];
        for oct in 0..8 {
            let ox = (oct & 1) as f32 * 2.0 - 1.0;
            let oy = ((oct >> 1) & 1) as f32 * 2.0 - 1.0;
            let oz = ((oct >> 2) & 1) as f32 * 2.0 - 1.0;
            let radial_fallback = normalize3([ox * 0.55, oy * 0.55 + 0.65, oz * 0.55], [0.0, 1.0, 0.0]);
            let n_oct = if acc.oct_area_acc[oct] > 1e-10 {
                normalize3(acc.oct_norm_acc[oct], radial_fallback)
            } else {
                radial_fallback
            };
            brick_norm_sum[0] += n_oct[0] * acc.oct_area_acc[oct].max(1e-6);
            brick_norm_sum[1] += n_oct[1] * acc.oct_area_acc[oct].max(1e-6);
            brick_norm_sum[2] += n_oct[2] * acc.oct_area_acc[oct].max(1e-6);

            let p16 = pack_oct_normal_8(n_oct) as u32;
            if (oct & 1) == 0 {
                octant_normals[oct >> 1] |= p16;
            } else {
                octant_normals[oct >> 1] |= p16 << 16;
            }
            let oct_luma = if acc.oct_area_acc[oct] > 1e-10 {
                acc.oct_luma_acc[oct] / acc.oct_area_acc[oct]
            } else {
                avg_luma
            };
            let bright = (oct_luma / avg_luma).clamp(0.65, 1.35);
            let q_bright = (((bright - 0.65) / 0.70).clamp(0.0, 1.0) * 15.0).round() as u32 & 0xF;
            let warmth = (0.25 + 0.45 * ((oct >> 1) & 1) as f32 + 0.15 * (oct & 1) as f32).clamp(0.0, 1.0);
            let q_warm = (warmth * 15.0).round() as u32 & 0xF;
            octant_luma_var[oct >> 2] |= (q_bright | (q_warm << 4)) << ((oct & 3) * 8);
        }

        let mut octant_crown_ao = [1.0f32; 8];
        for oct in 0..8 {
            if has_crown_ao && acc.oct_area_acc[oct] > 1e-10 {
                octant_crown_ao[oct] = (acc.oct_ao_acc[oct] / acc.oct_area_acc[oct]).clamp(0.05, 1.0);
            }
        }
        let octant_ao = compute_octant_ao(acc.occ, if has_crown_ao { Some(&octant_crown_ao) } else { None });
        let flash_norm = (underside_flash / SGGX_FLASH_MAX).clamp(0.0, 1.0);
        let brick = VoxelBrick {
            occupancy_lo: (acc.occ & 0xFFFF_FFFF) as u32,
            occupancy_hi: ((acc.occ >> 32) & 0xFFFF_FFFF) as u32,
            albedo_and_flash: pack_rgba8(avg_albedo[0], avg_albedo[1], avg_albedo[2], flash_norm),
            tint_and_transmittance: pack_rgba8(
                seasonal_tint[0],
                seasonal_tint[1],
                seasonal_tint[2],
                transmittance,
            ),
            origin_and_step: [origin[0], origin[1], origin[2], step],
            octant_normals,
            octant_ao,
            octant_luma_var,
        };
        let cull_sphere = compute_occupied_cull_sphere(origin, step, acc.occ);
        let sum_tint = [
            seasonal_tint[0] * acc.total_area,
            seasonal_tint[1] * acc.total_area,
            seasonal_tint[2] * acc.total_area,
        ];
        out.insert(
            bcoord,
            BuiltVoxelBrick {
                brick,
                cull_sphere,
                occupied_count,
                sigma_vert,
                density,
                gloss,
                underside_flash,
                transmittance,
                material_id: dominant_mat,
                total_area: acc.total_area,
                moment_diag: acc.moment_diag,
                sum_albedo: acc.sum_albedo,
                sum_tint,
                avg_normal: normalize3(brick_norm_sum, [0.0, 1.0, 0.0]),
                octant_crown_ao,
            },
        );
    }

    out
}

/// Exact 2x2x2 sparse-octree brick merge: every occupied child voxel `(cx, cy, cz)` in brick
/// `(bx, by, bz)` maps to its single exact parent voxel `(((bx&1)*4 + cx) >> 1, ...)` with
/// `parent_step = 2 * child_step` — zero cross-cell dilation and zero brick overlap across LODs.
pub fn merge_octree_child_bricks(
    children: &[((i32, i32, i32), &BuiltVoxelBrick)],
    grid_origin: [f32; 3],
    parent_coord: (i32, i32, i32),
    parent_step: f32,
) -> Option<BuiltVoxelBrick> {
    if children.is_empty() {
        return None;
    }
    let origin = [
        grid_origin[0] + (parent_coord.0 * 4) as f32 * parent_step,
        grid_origin[1] + (parent_coord.1 * 4) as f32 * parent_step,
        grid_origin[2] + (parent_coord.2 * 4) as f32 * parent_step,
    ];

    let mut occ: u64 = 0;
    let mut total_area = 0.0f32;
    let mut moment_diag = [0.0f32; 3];
    let mut sum_albedo = [0.0f32; 3];
    let mut sum_tint = [0.0f32; 3];
    let mut sum_gloss = 0.0f32;
    let mut sum_flash = 0.0f32;
    let mut sum_trans = 0.0f32;
    let mut sum_dens = 0.0f32;
    let mut oct_norm_acc = [[0.0f32; 3]; 8];
    let mut oct_luma_acc = [0.0f32; 8];
    let mut oct_ao_acc = [0.0f32; 8];
    let mut oct_area_acc = [0.0f32; 8];
    let mut any_crown_ao = false;
    let mut mat_area: BTreeMap<u16, f32> = BTreeMap::new();

    for &(ccoord, ch) in children {
        let ch_area = ch.total_area.max(1e-8);
        total_area += ch_area;
        for k in 0..3 {
            moment_diag[k] += ch.moment_diag[k];
            sum_albedo[k] += ch.sum_albedo[k];
            sum_tint[k] += ch.sum_tint[k];
        }
        sum_gloss += ch.gloss * ch_area;
        sum_flash += ch.underside_flash * ch_area;
        sum_trans += ch.transmittance * ch_area;
        sum_dens += ch.density * ch_area;
        *mat_area.entry(ch.material_id).or_insert(0.0) += ch_area;

        let ch_albedo = [
            ch.sum_albedo[0] / ch_area,
            ch.sum_albedo[1] / ch_area,
            ch.sum_albedo[2] / ch_area,
        ];
        let ch_luma = 0.2126 * ch_albedo[0] + 0.7152 * ch_albedo[1] + 0.0722 * ch_albedo[2];
        let ch_occ = ch.brick.occupancy();
        let per_vox_w = ch_area / (ch.occupied_count as f32).max(1.0);

        let ox_sub = ((ccoord.0 - parent_coord.0 * 2).clamp(0, 1) as usize) * 4;
        let oy_sub = ((ccoord.1 - parent_coord.1 * 2).clamp(0, 1) as usize) * 4;
        let oz_sub = ((ccoord.2 - parent_coord.2 * 2).clamp(0, 1) as usize) * 4;

        for cz in 0..4 {
            for cy in 0..4 {
                for cx in 0..4 {
                    if ((ch_occ >> (cx + (cy << 2) + (cz << 4))) & 1) == 0 {
                        continue;
                    }
                    let c_oct = (cx >> 1) | ((cy >> 1) << 1) | ((cz >> 1) << 2);
                    let cn = ch.brick.octant_normal(c_oct);
                    let c_ao = ch.octant_crown_ao[c_oct];
                    if c_ao < 0.999 {
                        any_crown_ao = true;
                    }
                    let px = ((ox_sub + cx) >> 1).min(3);
                    let py = ((oy_sub + cy) >> 1).min(3);
                    let pz = ((oz_sub + cz) >> 1).min(3);
                    let bit = px + (py << 2) + (pz << 4);
                    occ |= 1u64 << bit;
                    let p_oct = (px >> 1) | ((py >> 1) << 1) | ((pz >> 1) << 2);
                    oct_norm_acc[p_oct][0] += cn[0] * per_vox_w;
                    oct_norm_acc[p_oct][1] += cn[1] * per_vox_w;
                    oct_norm_acc[p_oct][2] += cn[2] * per_vox_w;
                    oct_luma_acc[p_oct] += ch_luma * per_vox_w;
                    oct_ao_acc[p_oct] += c_ao * per_vox_w;
                    oct_area_acc[p_oct] += per_vox_w;
                }
            }
        }
    }

    if occ == 0 {
        return None;
    }

    let inv_area = 1.0 / total_area.max(1e-10);
    let dominant_mat = mat_area
        .iter()
        .max_by(|a, b| a.1.total_cmp(b.1))
        .map(|(&m, _)| m)
        .unwrap_or(2);
    let sigma_vert = fit_sggx_sigma_vert(moment_diag, total_area);
    let gloss = (sum_gloss * inv_area).clamp(SGGX_GLOSS_MIN, SGGX_GLOSS_MAX);
    let underside_flash = (sum_flash * inv_area).clamp(0.0, SGGX_FLASH_MAX);
    let transmittance = (sum_trans * inv_area).clamp(0.05, 0.95);
    let density = (sum_dens * inv_area).clamp(0.25, 1.0);
    let avg_albedo = [
        (sum_albedo[0] * inv_area).clamp(0.02, 0.98),
        (sum_albedo[1] * inv_area).clamp(0.02, 0.98),
        (sum_albedo[2] * inv_area).clamp(0.02, 0.98),
    ];
    let avg_tint = [
        (sum_tint[0] * inv_area).clamp(0.02, 0.98),
        (sum_tint[1] * inv_area).clamp(0.02, 0.98),
        (sum_tint[2] * inv_area).clamp(0.02, 0.98),
    ];
    let avg_luma = (0.2126 * avg_albedo[0] + 0.7152 * avg_albedo[1] + 0.0722 * avg_albedo[2]).max(1e-4);

    let mut octant_normals = [0u32; 4];
    let mut octant_luma_var = [0u32; 2];
    let mut brick_norm_sum = [0.0f32; 3];
    for oct in 0..8 {
        let ox = (oct & 1) as f32 * 2.0 - 1.0;
        let oy = ((oct >> 1) & 1) as f32 * 2.0 - 1.0;
        let oz = ((oct >> 2) & 1) as f32 * 2.0 - 1.0;
        let radial_fallback = normalize3([ox * 0.55, oy * 0.55 + 0.65, oz * 0.55], [0.0, 1.0, 0.0]);
        let n_oct = if oct_area_acc[oct] > 1e-10 {
            normalize3(oct_norm_acc[oct], radial_fallback)
        } else {
            radial_fallback
        };
        brick_norm_sum[0] += n_oct[0] * oct_area_acc[oct].max(1e-6);
        brick_norm_sum[1] += n_oct[1] * oct_area_acc[oct].max(1e-6);
        brick_norm_sum[2] += n_oct[2] * oct_area_acc[oct].max(1e-6);

        let p16 = pack_oct_normal_8(n_oct) as u32;
        if (oct & 1) == 0 {
            octant_normals[oct >> 1] |= p16;
        } else {
            octant_normals[oct >> 1] |= p16 << 16;
        }
        let oct_luma = if oct_area_acc[oct] > 1e-10 {
            oct_luma_acc[oct] / oct_area_acc[oct]
        } else {
            avg_luma
        };
        let bright = (oct_luma / avg_luma).clamp(0.65, 1.35);
        let q_bright = (((bright - 0.65) / 0.70).clamp(0.0, 1.0) * 15.0).round() as u32 & 0xF;
        let warmth = (0.25 + 0.45 * ((oct >> 1) & 1) as f32 + 0.15 * (oct & 1) as f32).clamp(0.0, 1.0);
        let q_warm = (warmth * 15.0).round() as u32 & 0xF;
        octant_luma_var[oct >> 2] |= (q_bright | (q_warm << 4)) << ((oct & 3) * 8);
    }

    let mut octant_crown_ao = [1.0f32; 8];
    for oct in 0..8 {
        if any_crown_ao && oct_area_acc[oct] > 1e-10 {
            octant_crown_ao[oct] = (oct_ao_acc[oct] / oct_area_acc[oct]).clamp(0.05, 1.0);
        }
    }
    let octant_ao = compute_octant_ao(occ, if any_crown_ao { Some(&octant_crown_ao) } else { None });
    let occupied_count = occ.count_ones() as u8;
    let flash_norm = (underside_flash / SGGX_FLASH_MAX).clamp(0.0, 1.0);
    let brick = VoxelBrick {
        occupancy_lo: (occ & 0xFFFF_FFFF) as u32,
        occupancy_hi: ((occ >> 32) & 0xFFFF_FFFF) as u32,
        albedo_and_flash: pack_rgba8(avg_albedo[0], avg_albedo[1], avg_albedo[2], flash_norm),
        tint_and_transmittance: pack_rgba8(avg_tint[0], avg_tint[1], avg_tint[2], transmittance),
        origin_and_step: [origin[0], origin[1], origin[2], parent_step],
        octant_normals,
        octant_ao,
        octant_luma_var,
    };
    let cull_sphere = compute_occupied_cull_sphere(origin, parent_step, occ);
    Some(BuiltVoxelBrick {
        brick,
        cull_sphere,
        occupied_count,
        sigma_vert,
        density,
        gloss,
        underside_flash,
        transmittance,
        material_id: dominant_mat,
        total_area,
        moment_diag,
        sum_albedo,
        sum_tint,
        avg_normal: normalize3(brick_norm_sum, [0.0, 1.0, 0.0]),
        octant_crown_ao,
    })
}
