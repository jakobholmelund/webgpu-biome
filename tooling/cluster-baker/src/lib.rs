pub mod dag;
pub mod format;
pub mod gltf_load;
pub mod procedural;
pub mod raw_mesh;
pub mod voxel;

use std::collections::{HashMap, HashSet};

use format::{
    BVH_EMPTY_CHILD, BVH_LEAF_BIT, CmeshData, ROOT_PARENT_ERROR, decode_bvh_leaf, dequantize_pos,
    quantize_pos, unpack_pos_bits,
};
use procedural::SourceMesh;

#[derive(Clone, Copy, Debug)]
pub enum CutCamera {
    Perspective {
        cam_pos: [f32; 3],
        z_near: f32,
        proj_scale: f32, // viewport_height / (2 * tan(fov_y / 2))
        tau: f32,
        world_offset: [f32; 3],
        scale: [f32; 3],
    },
    Orthographic {
        world_per_texel: f32,
        tau: f32,
        scale: [f32; 3],
    },
}

#[inline]
fn max_scale(s: [f32; 3]) -> f32 {
    s[0].abs().max(s[1].abs()).max(s[2].abs()).max(1e-6)
}

#[inline]
fn eval_sphere_error(sphere: [f32; 4], err: f32, cam: CutCamera, use_far_bound: bool) -> f32 {
    if err <= 0.0 {
        return 0.0;
    }
    if err >= 1.0e29 {
        return ROOT_PARENT_ERROR;
    }
    match cam {
        CutCamera::Perspective {
            cam_pos,
            z_near,
            proj_scale,
            world_offset,
            scale,
            ..
        } => {
            let ms = max_scale(scale);
            let wx = sphere[0] * scale[0] + world_offset[0];
            let wy = sphere[1] * scale[1] + world_offset[1];
            let wz = sphere[2] * scale[2] + world_offset[2];
            let dx = wx - cam_pos[0];
            let dy = wy - cam_pos[1];
            let dz = wz - cam_pos[2];
            let dist = (dx * dx + dy * dy + dz * dz).sqrt();
            let rad = sphere[3] * ms;
            let denom = if use_far_bound {
                (dist + rad).max(z_near)
            } else {
                (dist - rad).max(z_near)
            };
            (err * ms / denom) * proj_scale
        }
        CutCamera::Orthographic {
            world_per_texel,
            scale,
            ..
        } => {
            let ms = max_scale(scale);
            (err * ms) / world_per_texel.max(1e-9)
        }
    }
}

#[inline]
fn cut_tau(cam: CutCamera) -> f32 {
    match cam {
        CutCamera::Perspective { tau, .. } | CutCamera::Orthographic { tau, .. } => tau,
    }
}

/// Evaluates the DAG cut via brute force over all clusters.
pub fn evaluate_cut_bruteforce(cmesh: &CmeshData, cam: CutCamera) -> Vec<u32> {
    let tau = cut_tau(cam);
    let mut active = Vec::new();
    for (i, c) in cmesh.clusters.iter().enumerate() {
        let self_err = eval_sphere_error(c.self_group_sphere, c.self_error, cam, false);
        let parent_err = eval_sphere_error(c.parent_group_sphere, c.parent_error, cam, false);
        if self_err <= tau && tau < parent_err {
            active.push(i as u32);
        }
    }
    active
}

/// Evaluates the DAG cut via top-down BVH4 traversal (matching GPU Pass 2 pruning math).
pub fn evaluate_cut_bvh4(cmesh: &CmeshData, cam: CutCamera) -> Vec<u32> {
    if cmesh.bvh_nodes.is_empty() {
        return Vec::new();
    }
    let tau = cut_tau(cam);
    let mut active = Vec::new();
    let mut stack = vec![0u32];

    while let Some(node_idx) = stack.pop() {
        let node = &cmesh.bvh_nodes[node_idx as usize];
        for slot in 0..4 {
            let cref = node.child_refs[slot];
            if cref == BVH_EMPTY_CHILD {
                continue;
            }
            let max_p = eval_sphere_error(node.spheres[slot], node.max_parent_error[slot], cam, false);
            if max_p <= tau {
                continue;
            }
            let min_s = eval_sphere_error(node.spheres[slot], node.min_self_error[slot], cam, true);
            if min_s > tau {
                continue;
            }

            if (cref & BVH_LEAF_BIT) != 0 {
                let (first, count) = decode_bvh_leaf(cref);
                for cid in first..(first + count) {
                    let c = &cmesh.clusters[cid as usize];
                    let self_err = eval_sphere_error(c.self_group_sphere, c.self_error, cam, false);
                    let parent_err = eval_sphere_error(c.parent_group_sphere, c.parent_error, cam, false);
                    if self_err <= tau && tau < parent_err {
                        active.push(cid);
                    }
                }
            } else {
                stack.push(cref);
            }
        }
    }
    active.sort_unstable();
    active
}

#[derive(Clone, Debug)]
pub struct CutTopologyReport {
    pub active_clusters: usize,
    pub active_triangles: usize,
    pub active_voxel_clusters: usize,
    pub active_voxels: usize,
    pub min_dag_level: u8,
    pub max_dag_level: u8,
    pub unmatched_edges: usize,
    pub odd_incidence_edges: usize,
    pub degenerate_edges: usize,
    pub boundary_loops: usize,
}

/// Inspects the exact 21-bit quantized triangle edges of all triangle clusters in `active_clusters`
/// (and counts any active `4x4x4` voxel brick clusters).
pub fn check_cut_topology(cmesh: &CmeshData, active_clusters: &[u32]) -> CutTopologyReport {
    // Key: canonical undirected quantized edge (min(a, b), max(a, b))
    // Value: (signed_orientation_sum, total_incidence_count)
    let mut edges: HashMap<([u32; 3], [u32; 3]), (i32, u32)> = HashMap::new();
    let mut active_triangles = 0usize;
    let mut active_voxel_clusters = 0usize;
    let mut active_voxels = 0usize;
    let mut min_dag_level = u8::MAX;
    let mut max_dag_level = 0u8;
    let mut degenerate_edges = 0usize;

    for &cid in active_clusters {
        let c = &cmesh.clusters[cid as usize];
        let level = c.dag_level();
        min_dag_level = min_dag_level.min(level);
        max_dag_level = max_dag_level.max(level);

        if c.is_voxel() {
            active_voxel_clusters += 1;
            let brick = &cmesh.voxel_bricks[c.vertex_offset as usize];
            active_voxels += brick.occupancy().count_ones() as usize;
            continue;
        }

        let v_off = c.vertex_offset as usize;
        let t_off = c.tri_byte_offset as usize;
        let t_count = c.tri_count();
        active_triangles += t_count;

        for t in 0..t_count {
            let i0 = cmesh.index_bytes[t_off + t * 3] as usize;
            let i1 = cmesh.index_bytes[t_off + t * 3 + 1] as usize;
            let i2 = cmesh.index_bytes[t_off + t * 3 + 2] as usize;

            let v0 = cmesh.vertices[v_off + i0];
            let v1 = cmesh.vertices[v_off + i1];
            let v2 = cmesh.vertices[v_off + i2];
            let q0 = unpack_pos_bits(v0.pos0, v0.pos1).0;
            let q1 = unpack_pos_bits(v1.pos0, v1.pos1).0;
            let q2 = unpack_pos_bits(v2.pos0, v2.pos1).0;

            for (a, b) in [(q0, q1), (q1, q2), (q2, q0)] {
                if a == b {
                    degenerate_edges += 1;
                    continue;
                }
                if a < b {
                    let e = edges.entry((a, b)).or_insert((0, 0));
                    e.0 += 1;
                    e.1 += 1;
                } else {
                    let e = edges.entry((b, a)).or_insert((0, 0));
                    e.0 -= 1;
                    e.1 += 1;
                }
            }
        }
    }

    let mut unmatched_edges = 0usize;
    let mut odd_incidence_edges = 0usize;
    let mut boundary_next: HashMap<[u32; 3], Vec<[u32; 3]>> = HashMap::new();

    for (&(a, b), &(signed, count)) in &edges {
        if signed != 0 {
            unmatched_edges += 1;
            if signed > 0 {
                for _ in 0..signed {
                    boundary_next.entry(a).or_default().push(b);
                }
            } else {
                for _ in 0..(-signed) {
                    boundary_next.entry(b).or_default().push(a);
                }
            }
        }
        if count % 2 != 0 {
            odd_incidence_edges += 1;
        }
    }

    // Count connected boundary components (for open-mesh verification)
    let mut boundary_loops = 0usize;
    if !boundary_next.is_empty() {
        let mut adj: HashMap<[u32; 3], Vec<[u32; 3]>> = HashMap::new();
        for (&u, vs) in &boundary_next {
            for &v in vs {
                adj.entry(u).or_default().push(v);
                adj.entry(v).or_default().push(u);
            }
        }
        let mut visited: HashSet<[u32; 3]> = HashSet::new();
        for &start in adj.keys() {
            if visited.insert(start) {
                boundary_loops += 1;
                let mut stack = vec![start];
                while let Some(curr) = stack.pop() {
                    if let Some(nbs) = adj.get(&curr) {
                        for &nb in nbs {
                            if visited.insert(nb) {
                                stack.push(nb);
                            }
                        }
                    }
                }
            }
        }
    }

    CutTopologyReport {
        active_clusters: active_clusters.len(),
        active_triangles,
        active_voxel_clusters,
        active_voxels,
        min_dag_level,
        max_dag_level,
        unmatched_edges,
        odd_incidence_edges,
        degenerate_edges,
        boundary_loops,
    }
}

struct Rng64(u64);
impl Rng64 {
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    fn next_f32(&mut self) -> f32 {
        ((self.next_u64() >> 40) as f32) / 16777215.0
    }
    fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.next_f32()
    }
}

#[derive(Clone, Debug)]
pub struct MultiCutSummary {
    pub total_cuts: usize,
    pub perspective_cuts: usize,
    pub orthographic_cuts: usize,
    pub distinct_dag_levels_seen: usize,
    pub min_active_clusters: usize,
    pub max_active_clusters: usize,
    pub total_cracks: usize,
}

/// Runs `num_perspective + num_ortho` deterministic random camera cuts verifying:
/// 1. BVH4 traversal produces the exact same cluster set as brute-force DAG evaluation.
/// 2. Every cut is non-empty and topologically crack-free (0 unmatched edges for closed meshes,
///    or exactly 1 boundary loop for open patch meshes).
pub fn verify_random_cuts(
    cmesh: &CmeshData,
    num_perspective: usize,
    num_ortho: usize,
    closed_manifold: bool,
    seed: u64,
) -> Result<MultiCutSummary, String> {
    let mut rng = Rng64(seed.max(1));
    let center = [
        cmesh.header.aabb_min[0] + cmesh.header.extent_scale * 0.5,
        cmesh.header.aabb_min[1] + cmesh.header.extent_scale * 0.5,
        cmesh.header.aabb_min[2] + cmesh.header.extent_scale * 0.5,
    ];
    let r = (cmesh.header.extent_scale * 0.6).max(1.0);

    let mut levels_seen: HashSet<u8> = HashSet::new();
    let mut min_active = usize::MAX;
    let mut max_active = 0usize;

    let mut cameras = Vec::with_capacity(num_perspective + num_ortho);
    for i in 0..num_perspective {
        // Sample across close-up, inside-sphere, mid-range, and far distances.
        let dist_mult = match i % 5 {
            0 => rng.range(0.1, 0.9),
            1 => rng.range(0.9, 2.2),
            2 => rng.range(2.2, 6.0),
            3 => rng.range(6.0, 20.0),
            _ => rng.range(20.0, 80.0),
        };
        let theta = rng.range(0.0, std::f32::consts::TAU);
        let z_dir = rng.range(-1.0, 1.0);
        let xy = (1.0 - z_dir * z_dir).max(0.0).sqrt();
        let dir = [xy * theta.cos(), z_dir, xy * theta.sin()];
        let dist = dist_mult * r;

        let scale = if i % 3 == 0 {
            [rng.range(0.6, 2.5), rng.range(0.6, 2.5), rng.range(0.6, 2.5)]
        } else {
            let s = rng.range(0.5, 2.5);
            [s, s, s]
        };
        let world_offset = [rng.range(-50.0, 50.0), rng.range(-20.0, 20.0), rng.range(-50.0, 50.0)];
        let cam_pos = [
            center[0] * scale[0] + world_offset[0] + dir[0] * dist,
            center[1] * scale[1] + world_offset[1] + dir[1] * dist,
            center[2] * scale[2] + world_offset[2] + dir[2] * dist,
        ];
        let fov_deg = rng.range(25.0, 100.0);
        let vh = rng.range(480.0, 2160.0);
        let proj_scale = vh / (2.0 * (fov_deg.to_radians() * 0.5).tan());
        let tau = rng.range(0.35, 6.0);
        cameras.push(CutCamera::Perspective {
            cam_pos,
            z_near: 0.1,
            proj_scale,
            tau,
            world_offset,
            scale,
        });
    }

    for i in 0..num_ortho {
        let log_wpt = rng.range(-3.0, 1.0); // 0.001 m/texel .. 10 m/texel
        let world_per_texel = 10.0f32.powf(log_wpt) * (r * 0.05);
        let tau = rng.range(0.5, 4.0);
        let scale = if i % 2 == 0 {
            [1.0, 1.0, 1.0]
        } else {
            [rng.range(0.5, 2.5), rng.range(0.5, 2.5), rng.range(0.5, 2.5)]
        };
        cameras.push(CutCamera::Orthographic {
            world_per_texel,
            tau,
            scale,
        });
    }

    for (cut_idx, &cam) in cameras.iter().enumerate() {
        let brute = evaluate_cut_bruteforce(cmesh, cam);
        let bvh = evaluate_cut_bvh4(cmesh, cam);
        if brute != bvh {
            return Err(format!(
                "cut {cut_idx}: BVH4 cut ({} clusters) != brute-force cut ({} clusters) for {cam:?}",
                bvh.len(),
                brute.len()
            ));
        }
        if bvh.is_empty() {
            return Err(format!("cut {cut_idx}: empty cut for {cam:?}"));
        }

        let report = check_cut_topology(cmesh, &bvh);
        for &cid in &bvh {
            levels_seen.insert(cmesh.clusters[cid as usize].dag_level());
        }
        min_active = min_active.min(report.active_clusters);
        max_active = max_active.max(report.active_clusters);

        if report.degenerate_edges > 0 {
            return Err(format!(
                "cut {cut_idx}: {} degenerate edges for {cam:?}",
                report.degenerate_edges
            ));
        }

        if closed_manifold {
            if report.unmatched_edges != 0 || report.odd_incidence_edges != 0 {
                return Err(format!(
                    "cut {cut_idx}: CRACK DETECTED on closed manifold! unmatched_edges={}, odd_incidence_edges={}, clusters={}, tris={}, levels={}..{} for {cam:?}",
                    report.unmatched_edges,
                    report.odd_incidence_edges,
                    report.active_clusters,
                    report.active_triangles,
                    report.min_dag_level,
                    report.max_dag_level
                ));
            }
        } else if report.boundary_loops != 1 {
            return Err(format!(
                "cut {cut_idx}: INTERIOR CRACK/HOLE on open mesh! expected 1 outer boundary loop, got {} (unmatched_edges={}) for {cam:?}",
                report.boundary_loops,
                report.unmatched_edges
            ));
        }
    }

    Ok(MultiCutSummary {
        total_cuts: cameras.len(),
        perspective_cuts: num_perspective,
        orthographic_cuts: num_ortho,
        distinct_dag_levels_seen: levels_seen.len(),
        min_active_clusters: min_active,
        max_active_clusters: max_active,
        total_cracks: 0,
    })
}

#[derive(Clone, Debug)]
pub struct FoliageVoxelCutSummary {
    pub total_cuts: usize,
    pub cuts_with_foliage_tris: usize,
    pub cuts_with_voxels: usize,
    pub cuts_with_mixed_tri_and_voxel: usize,
    pub distinct_dag_levels_seen: usize,
    pub missing_volume_triangles: usize,
    pub wood_unmatched_edges: usize,
}

type QuantizedTriKey = ([u32; 3], [u32; 3], [u32; 3]);

#[inline]
fn canonical_tri_q(a: [u32; 3], b: [u32; 3], c: [u32; 3]) -> QuantizedTriKey {
    if a <= b && a <= c {
        (a, b, c)
    } else if b <= a && b <= c {
        (b, c, a)
    } else {
        (c, a, b)
    }
}

/// Verifies a hybrid solid-wood + voxelized-foliage `.cmesh` across `num_perspective + num_ortho`
/// random distances spanning close-up 3D shoots, mid-range mixed cuts, and distant voxel bricks:
/// 1. BVH4 traversal matches brute-force cut bit-for-bit on every camera.
/// 2. Solid wood manifold triangles (`material_id == 1`) have 0 cracks (`0` unmatched edges).
/// 3. Zero missing foliage volume: every valid source foliage triangle centroid is covered by
///    EITHER an active foliage triangle cluster OR an occupied cell in an active `VoxelBrick`.
pub fn verify_foliage_voxel_cuts(
    cmesh: &CmeshData,
    source: &SourceMesh,
    num_perspective: usize,
    num_ortho: usize,
    seed: u64,
) -> Result<FoliageVoxelCutSummary, String> {
    let mut rng = Rng64(seed.max(1));
    let aabb_min = cmesh.header.aabb_min;
    let extent = cmesh.header.extent_scale;
    let center = [
        aabb_min[0] + extent * 0.5,
        aabb_min[1] + extent * 0.5,
        aabb_min[2] + extent * 0.5,
    ];
    let r = (extent * 0.6).max(0.5);

    // Precompute quantized triangle keys & centroids for all valid source foliage triangles.
    // When `source.tri_is_foliage` is absent (e.g. external `.glb` baked with `--voxelize-foliage`),
    // mirror `bake_cmesh`'s automatic porous-component classifier so watertight solid trunks/twigs
    // are checked as manifold wood rather than misclassified as foliage.
    let mut valid_tris: Vec<(QuantizedTriKey, [f32; 3], bool)> = Vec::new();
    let mut pos_id_map: HashMap<[u32; 3], u32> = HashMap::new();
    let mut clean_pos_indices: Vec<u32> = Vec::new();
    let has_flag = source.tri_is_foliage.len() * 3 == source.indices.len();
    for (ti, tri) in source.indices.chunks_exact(3).enumerate() {
        let q0 = quantize_pos(source.positions[tri[0] as usize], aabb_min, extent);
        let q1 = quantize_pos(source.positions[tri[1] as usize], aabb_min, extent);
        let q2 = quantize_pos(source.positions[tri[2] as usize], aabb_min, extent);
        if q0 == q1 || q1 == q2 || q2 == q0 {
            continue;
        }
        let p0 = dequantize_pos(q0, aabb_min, extent);
        let p1 = dequantize_pos(q1, aabb_min, extent);
        let p2 = dequantize_pos(q2, aabb_min, extent);
        let centroid = [
            (p0[0] + p1[0] + p2[0]) / 3.0,
            (p0[1] + p1[1] + p2[1]) / 3.0,
            (p0[2] + p1[2] + p2[2]) / 3.0,
        ];
        if !has_flag {
            for q in [q0, q1, q2] {
                let next = pos_id_map.len() as u32;
                let id = *pos_id_map.entry(q).or_insert(next);
                clean_pos_indices.push(id);
            }
        }
        valid_tris.push((
            canonical_tri_q(q0, q1, q2),
            centroid,
            if has_flag { source.tri_is_foliage[ti] } else { false },
        ));
    }
    let auto_foliage = if has_flag {
        Vec::new()
    } else {
        let pos_remap: Vec<u32> = (0..pos_id_map.len() as u32).collect();
        crate::dag::classify_porous_foliage_tris(&clean_pos_indices, &pos_remap)
    };
    let mut foliage_tris: Vec<(QuantizedTriKey, [f32; 3])> = Vec::new();
    let mut foliage_tri_key_set: HashSet<QuantizedTriKey> = HashSet::new();
    for (i, &(tri_key, centroid, flagged)) in valid_tris.iter().enumerate() {
        let is_f = if has_flag { flagged } else { auto_foliage[i] };
        if is_f {
            foliage_tris.push((tri_key, centroid));
            foliage_tri_key_set.insert(tri_key);
        }
    }

    let mut cameras = Vec::with_capacity(num_perspective + num_ortho);
    for i in 0..num_perspective {
        let dist_mult = match i % 5 {
            0 => rng.range(0.4, 2.0),   // close-up: pure 3D triangles
            1 => rng.range(2.0, 8.0),   // near-mid: triangle -> voxel boundary
            2 => rng.range(8.0, 25.0),  // mid: fine voxel bricks
            3 => rng.range(25.0, 75.0), // mid-far: medium voxel bricks
            _ => rng.range(75.0, 240.0),// far: root voxel brick
        };
        let theta = rng.range(0.0, std::f32::consts::TAU);
        let z_dir = rng.range(-0.9, 0.9);
        let xy = (1.0 - z_dir * z_dir).max(0.0).sqrt();
        let dir = [xy * theta.cos(), z_dir, xy * theta.sin()];
        let dist = dist_mult * r;
        let cam_pos = [
            center[0] + dir[0] * dist,
            center[1] + dir[1] * dist,
            center[2] + dir[2] * dist,
        ];
        let proj_scale = rng.range(600.0, 1400.0);
        let tau = rng.range(0.75, 2.25);
        cameras.push(CutCamera::Perspective {
            cam_pos,
            z_near: 0.1,
            proj_scale,
            tau,
            world_offset: [0.0; 3],
            scale: [1.0; 3],
        });
    }
    for _ in 0..num_ortho {
        let log_wpt = rng.range(-3.0, 0.6);
        let world_per_texel = 10.0f32.powf(log_wpt) * (r * 0.12);
        let tau = rng.range(0.8, 2.5);
        cameras.push(CutCamera::Orthographic {
            world_per_texel,
            tau,
            scale: [1.0; 3],
        });
    }

    let mut cuts_with_foliage_tris = 0usize;
    let mut cuts_with_voxels = 0usize;
    let mut cuts_with_mixed = 0usize;
    let mut levels_seen: HashSet<u8> = HashSet::new();

    for (cut_idx, &cam) in cameras.iter().enumerate() {
        let brute = evaluate_cut_bruteforce(cmesh, cam);
        let bvh = evaluate_cut_bvh4(cmesh, cam);
        if brute != bvh {
            return Err(format!(
                "foliage cut {cut_idx}: BVH4 ({}) != brute-force ({})",
                bvh.len(),
                brute.len()
            ));
        }
        if bvh.is_empty() {
            return Err(format!("foliage cut {cut_idx}: empty cut"));
        }

        let mut active_foliage_tri_set: HashSet<QuantizedTriKey> = HashSet::new();
        let mut active_bricks: Vec<usize> = Vec::new();
        let mut wood_clusters: Vec<u32> = Vec::new();
        let mut has_f_tri = false;
        let mut has_vox = false;

        for &cid in &bvh {
            let c = &cmesh.clusters[cid as usize];
            levels_seen.insert(c.dag_level());
            if c.is_voxel() {
                has_vox = true;
                active_bricks.push(c.vertex_offset as usize);
            } else {
                let v_off = c.vertex_offset as usize;
                let t_off = c.tri_byte_offset as usize;
                let is_foliage_tri_cluster = c.dag_level() == 0 && c.tri_count() > 0 && {
                    let i0 = cmesh.index_bytes[t_off] as usize;
                    let i1 = cmesh.index_bytes[t_off + 1] as usize;
                    let i2 = cmesh.index_bytes[t_off + 2] as usize;
                    let q0 = unpack_pos_bits(cmesh.vertices[v_off + i0].pos0, cmesh.vertices[v_off + i0].pos1).0;
                    let q1 = unpack_pos_bits(cmesh.vertices[v_off + i1].pos0, cmesh.vertices[v_off + i1].pos1).0;
                    let q2 = unpack_pos_bits(cmesh.vertices[v_off + i2].pos0, cmesh.vertices[v_off + i2].pos1).0;
                    foliage_tri_key_set.contains(&canonical_tri_q(q0, q1, q2))
                };
                if is_foliage_tri_cluster {
                    has_f_tri = true;
                    for t in 0..c.tri_count() {
                        let i0 = cmesh.index_bytes[t_off + t * 3] as usize;
                        let i1 = cmesh.index_bytes[t_off + t * 3 + 1] as usize;
                        let i2 = cmesh.index_bytes[t_off + t * 3 + 2] as usize;
                        let q0 = unpack_pos_bits(cmesh.vertices[v_off + i0].pos0, cmesh.vertices[v_off + i0].pos1).0;
                        let q1 = unpack_pos_bits(cmesh.vertices[v_off + i1].pos0, cmesh.vertices[v_off + i1].pos1).0;
                        let q2 = unpack_pos_bits(cmesh.vertices[v_off + i2].pos0, cmesh.vertices[v_off + i2].pos1).0;
                        active_foliage_tri_set.insert(canonical_tri_q(q0, q1, q2));
                    }
                } else {
                    wood_clusters.push(cid);
                }
            }
        }

        if has_f_tri {
            cuts_with_foliage_tris += 1;
        }
        if has_vox {
            cuts_with_voxels += 1;
        }
        if has_f_tri && has_vox {
            cuts_with_mixed += 1;
        }

        // Check solid wood watertightness
        if !wood_clusters.is_empty() {
            let wrep = check_cut_topology(cmesh, &wood_clusters);
            if wrep.unmatched_edges != 0 || wrep.odd_incidence_edges != 0 {
                return Err(format!(
                    "foliage cut {cut_idx}: wood sub-mesh crack detected! unmatched={}, odd={}",
                    wrep.unmatched_edges, wrep.odd_incidence_edges
                ));
            }
        }

        // Check 100% foliage volume coverage (every source foliage tri covered by tri OR occupied voxel)
        for &(tri_key, centroid) in &foliage_tris {
            if active_foliage_tri_set.contains(&tri_key) {
                continue;
            }
            let mut covered_by_voxel = false;
            for &bi in &active_bricks {
                let brick = &cmesh.voxel_bricks[bi];
                let o = brick.origin_and_step;
                let st = o[3];
                let gx = (centroid[0] - o[0]) / st;
                let gy = (centroid[1] - o[1]) / st;
                let gz = (centroid[2] - o[2]) / st;
                if (0.0..4.0).contains(&gx) && (0.0..4.0).contains(&gy) && (0.0..4.0).contains(&gz)
                {
                    let x = (gx.floor() as usize).min(3);
                    let y = (gy.floor() as usize).min(3);
                    let z = (gz.floor() as usize).min(3);
                    if brick.is_occupied(x, y, z) {
                        covered_by_voxel = true;
                        break;
                    }
                }
            }
            if !covered_by_voxel {
                return Err(format!(
                    "foliage cut {cut_idx}: MISSING VOLUME! source foliage triangle centroid {centroid:?} not covered by active triangles ({}) or {} active voxel bricks for {cam:?}",
                    active_foliage_tri_set.len(),
                    active_bricks.len()
                ));
            }
        }
    }

    Ok(FoliageVoxelCutSummary {
        total_cuts: cameras.len(),
        cuts_with_foliage_tris,
        cuts_with_voxels,
        cuts_with_mixed_tri_and_voxel: cuts_with_mixed,
        distinct_dag_levels_seen: levels_seen.len(),
        missing_volume_triangles: 0,
        wood_unmatched_edges: 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dag::{BakeConfig, bake_cmesh, build_collision_proxy};
    use crate::format::{
        CmeshData, dequantize_pos, pack_oct_normal, pack_pos_bits, pack_uv_f16, quantize_pos,
        unpack_oct_normal, unpack_pos_bits, unpack_uv_f16, write_coll_bytes,
    };
    use crate::gltf_load::load_gltf_mesh;
    use crate::procedural::{generate_procedural_cliff, generate_procedural_open_cliff_wall};

    #[test]
    fn quantization_and_packing_round_trip() {
        let aabb_min = [-100.0, -50.0, -75.0];
        let extent = 200.0;
        let samples = [
            [-100.0, -50.0, -75.0],
            [100.0, 150.0, 125.0],
            [0.0, 12.345, -18.765],
            [-33.333, 44.444, 55.555],
        ];
        for &p in &samples {
            let q = quantize_pos(p, aabb_min, extent);
            for sign_neg in [false, true] {
                let (p0, p1) = pack_pos_bits(q, sign_neg);
                let (q2, s2) = unpack_pos_bits(p0, p1);
                assert_eq!(q, q2);
                assert_eq!(sign_neg, s2);
            }
            let dp = dequantize_pos(q, aabb_min, extent);
            for k in 0..3 {
                assert!(
                    (dp[k] - p[k]).abs() <= extent / (2_097_151.0 * 2.0) + 1e-4,
                    "quant error too large on axis {k}: {} vs {}",
                    dp[k],
                    p[k]
                );
            }
        }

        // Octahedral normal round-trip
        for n in [
            [1.0f32, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 0.0, 1.0],
            [0.0, 0.0, -1.0],
            [-0.57735, -0.57735, -0.57735],
            [0.3, 0.7, -0.648],
        ] {
            let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
            let nu = [n[0] / len, n[1] / len, n[2] / len];
            let packed = pack_oct_normal(nu);
            let dec = unpack_oct_normal(packed);
            let dot = nu[0] * dec[0] + nu[1] * dec[1] + nu[2] * dec[2];
            assert!(dot > 0.9999, "oct normal dot too low: {dot} for {nu:?} -> {dec:?}");
        }

        // UV f16 round-trip
        for uv in [[0.0, 0.0], [1.0, 1.0], [2.5, -3.25], [0.125, 0.875]] {
            let packed = pack_uv_f16(uv);
            let dec = unpack_uv_f16(packed);
            assert!((dec[0] - uv[0]).abs() < 1e-3);
            assert!((dec[1] - uv[1]).abs() < 1e-3);
        }
    }

    #[test]
    fn closed_procedural_cliff_100_random_cuts_zero_cracks() {
        // 49,152-triangle closed manifold cliff (subdiv=64) gives a deep multi-level DAG fast in debug & release.
        let mesh = generate_procedural_cliff(64, 42);
        assert_eq!(mesh.indices.len() / 3, 12 * 64 * 64);

        let (baked, stats) = bake_cmesh(&mesh, &BakeConfig::default()).expect("bake should succeed");
        assert!(stats.dag_levels >= 4, "expected deep DAG, got {} levels", stats.dag_levels);
        assert!(stats.max_bvh_depth <= 16);

        // Round-trip through raw .cmesh v1 binary bytes to verify alignment & serialization!
        let bytes = baked.to_bytes();
        assert_eq!(bytes.len() % 16, 0);
        let loaded = CmeshData::from_bytes(&bytes).expect("from_bytes round-trip failed");
        assert_eq!(loaded.clusters.len(), baked.clusters.len());
        assert_eq!(loaded.bvh_nodes.len(), baked.bvh_nodes.len());
        assert_eq!(loaded.vertices.len(), baked.vertices.len());

        // Mandatory Gate: 100 random perspective + orthographic cuts with 0 cracks!
        let summary = verify_random_cuts(&loaded, 75, 25, true, 0xCAFE_BABE)
            .expect("closed cliff crack test must pass with 0 cracks");
        assert_eq!(summary.total_cuts, 100);
        assert_eq!(summary.total_cracks, 0);
        assert!(
            summary.distinct_dag_levels_seen >= 3,
            "cuts should exercise multiple DAG levels, only saw {}",
            summary.distinct_dag_levels_seen
        );
        assert!(
            summary.min_active_clusters < summary.max_active_clusters,
            "cuts should vary cluster count across distances ({}..{})",
            summary.min_active_clusters,
            summary.max_active_clusters
        );
    }

    #[test]
    fn open_cliff_wall_100_random_cuts_zero_interior_cracks() {
        let mesh = generate_procedural_open_cliff_wall(96, 96, 1337);
        let (baked, stats) = bake_cmesh(&mesh, &BakeConfig::default()).expect("bake open wall");
        assert!(stats.dag_levels >= 3);

        let bytes = baked.to_bytes();
        let loaded = CmeshData::from_bytes(&bytes).expect("round-trip open wall");

        let summary = verify_random_cuts(&loaded, 75, 25, false, 0x1234_5678)
            .expect("open wall crack test must have 0 interior cracks");
        assert_eq!(summary.total_cuts, 100);
        assert_eq!(summary.total_cracks, 0);
        assert!(summary.distinct_dag_levels_seen >= 3);
    }

    #[test]
    fn tiny_cube_mesh_and_collision_proxy() {
        let mesh = generate_procedural_cliff(2, 7); // 48 triangles (tiny mesh <= 1 cluster)
        let (baked, stats) = bake_cmesh(&mesh, &BakeConfig::default()).expect("bake tiny");
        assert!(stats.cluster_count >= 1);
        assert!(stats.bvh_node_count >= 1);
        let loaded = CmeshData::from_bytes(&baked.to_bytes()).expect("round-trip tiny");
        let summary = verify_random_cuts(&loaded, 20, 10, true, 99).expect("tiny mesh cuts");
        assert_eq!(summary.total_cracks, 0);

        let (cpos, cidx, aabb_min, extent) = build_collision_proxy(&mesh, 24).expect("coll proxy");
        assert!(!cpos.is_empty() && !cidx.is_empty());
        let coll = write_coll_bytes(&cpos, &cidx, aabb_min, extent);
        assert_eq!(coll.len() % 16, 0);
        assert_eq!(&coll[0..4], b"COLL");
    }

    #[test]
    fn glb_loader_and_crack_free_bake() {
        // Synthesize a valid binary .glb from a procedural subdivided cliff (subdiv=24 => 6,912 tris)
        let src = generate_procedural_cliff(24, 999);
        let pos_bytes: &[u8] = bytemuck::cast_slice(&src.positions);
        let norm_bytes: &[u8] = bytemuck::cast_slice(&src.normals);
        let uv_bytes: &[u8] = bytemuck::cast_slice(&src.uvs);
        let idx_bytes: &[u8] = bytemuck::cast_slice(&src.indices);

        let mut bin = Vec::new();
        let pos_off = bin.len();
        bin.extend_from_slice(pos_bytes);
        let norm_off = bin.len();
        bin.extend_from_slice(norm_bytes);
        let uv_off = bin.len();
        bin.extend_from_slice(uv_bytes);
        let idx_off = bin.len();
        bin.extend_from_slice(idx_bytes);
        while bin.len() % 4 != 0 {
            bin.push(0);
        }

        let mut pmin = [f32::INFINITY; 3];
        let mut pmax = [f32::NEG_INFINITY; 3];
        for p in &src.positions {
            for k in 0..3 {
                pmin[k] = pmin[k].min(p[k]);
                pmax[k] = pmax[k].max(p[k]);
            }
        }

        let json_str = format!(
            r#"{{
  "asset": {{"version": "2.0"}},
  "scene": 0,
  "scenes": [{{"nodes": [0]}}],
  "nodes": [{{"mesh": 0, "translation": [1.0, 2.0, -3.0], "scale": [1.2, 1.0, 0.9]}}],
  "meshes": [{{"primitives": [{{"attributes": {{"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2}}, "indices": 3}}]}}],
  "buffers": [{{"byteLength": {}}}],
  "bufferViews": [
    {{"buffer": 0, "byteOffset": {}, "byteLength": {}}},
    {{"buffer": 0, "byteOffset": {}, "byteLength": {}}},
    {{"buffer": 0, "byteOffset": {}, "byteLength": {}}},
    {{"buffer": 0, "byteOffset": {}, "byteLength": {}}}
  ],
  "accessors": [
    {{"bufferView": 0, "componentType": 5126, "count": {}, "type": "VEC3", "min": [{}, {}, {}], "max": [{}, {}, {}]}},
    {{"bufferView": 1, "componentType": 5126, "count": {}, "type": "VEC3"}},
    {{"bufferView": 2, "componentType": 5126, "count": {}, "type": "VEC2"}},
    {{"bufferView": 3, "componentType": 5125, "count": {}, "type": "SCALAR"}}
  ]
}}"#,
            bin.len(),
            pos_off,
            pos_bytes.len(),
            norm_off,
            norm_bytes.len(),
            uv_off,
            uv_bytes.len(),
            idx_off,
            idx_bytes.len(),
            src.positions.len(),
            pmin[0],
            pmin[1],
            pmin[2],
            pmax[0],
            pmax[1],
            pmax[2],
            src.normals.len(),
            src.uvs.len(),
            src.indices.len()
        );
        let mut json_bytes = json_str.into_bytes();
        while json_bytes.len() % 4 != 0 {
            json_bytes.push(b' ');
        }

        let total_len = 12 + 8 + json_bytes.len() + 8 + bin.len();
        let mut glb = Vec::with_capacity(total_len);
        glb.extend_from_slice(&0x4654_6C67u32.to_le_bytes()); // "glTF"
        glb.extend_from_slice(&2u32.to_le_bytes());
        glb.extend_from_slice(&(total_len as u32).to_le_bytes());
        glb.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
        glb.extend_from_slice(&0x4E4F_534Au32.to_le_bytes()); // "JSON"
        glb.extend_from_slice(&json_bytes);
        glb.extend_from_slice(&(bin.len() as u32).to_le_bytes());
        glb.extend_from_slice(&0x004E_4942u32.to_le_bytes()); // "BIN\0"
        glb.extend_from_slice(&bin);

        let tmp = std::env::temp_dir().join("cluster_baker_test_cliff.glb");
        std::fs::write(&tmp, &glb).expect("write temp glb");
        let loaded_mesh = load_gltf_mesh(&tmp).expect("load glb");
        let _ = std::fs::remove_file(&tmp);

        assert_eq!(loaded_mesh.indices.len(), src.indices.len());
        assert!(loaded_mesh.has_uvs);

        let (baked, stats) = bake_cmesh(&loaded_mesh, &BakeConfig::default()).expect("bake glb");
        assert!(stats.dag_levels >= 3);
        let roundtrip = CmeshData::from_bytes(&baked.to_bytes()).expect("roundtrip glb cmesh");
        let summary = verify_random_cuts(&roundtrip, 75, 25, true, 0xDEAD_BEEF)
            .expect("glb baked mesh must have 0 cracks");
        assert_eq!(summary.total_cracks, 0);
    }

    fn build_minimal_glb(json: &str, bin: &[u8]) -> Vec<u8> {
        let mut jb = json.as_bytes().to_vec();
        while !jb.len().is_multiple_of(4) {
            jb.push(b' ');
        }
        let mut bb = bin.to_vec();
        while !bb.len().is_multiple_of(4) {
            bb.push(0);
        }
        let total = 12 + 8 + jb.len() + 8 + bb.len();
        let mut glb = Vec::with_capacity(total);
        glb.extend_from_slice(&0x4654_6C67u32.to_le_bytes());
        glb.extend_from_slice(&2u32.to_le_bytes());
        glb.extend_from_slice(&(total as u32).to_le_bytes());
        glb.extend_from_slice(&(jb.len() as u32).to_le_bytes());
        glb.extend_from_slice(&0x4E4F_534Au32.to_le_bytes());
        glb.extend_from_slice(&jb);
        glb.extend_from_slice(&(bb.len() as u32).to_le_bytes());
        glb.extend_from_slice(&0x004E_4942u32.to_le_bytes());
        glb.extend_from_slice(&bb);
        glb
    }

    #[test]
    fn glb_rotated_mirrored_and_partial_normals_preserved() {
        // Node 0: triangle in XY plane (normal +Z) rotated +90 deg around Y and scaled non-uniformly ->
        // geometric normal must match loaded normal (+1, 0, 0) instead of being transposed/inverted!
        // Node 1: mirrored scale [-1, 1.5, 0.8] rotated around Z -> winding flipped & outward normal preserved.
        // Node 2: two primitives — prim 0 has custom normal [0,1,0], prim 1 omits NORMAL, prim 2 uses TriangleStrip.
        let pos_tri: [[f32; 3]; 3] = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]];
        let norm_z: [[f32; 3]; 3] = [[0.0, 0.0, 1.0]; 3];
        let norm_y: [[f32; 3]; 3] = [[0.0, 1.0, 0.0]; 3];
        let pos_strip: [[f32; 3]; 4] = [
            [4.0, 0.0, 0.0],
            [5.0, 0.0, 0.0],
            [4.0, 1.0, 0.0],
            [5.0, 1.0, 0.0],
        ];
        let idx_tri: [u32; 3] = [0, 1, 2];

        let mut bin = Vec::new();
        let o_pos_tri = bin.len();
        bin.extend_from_slice(bytemuck::cast_slice(&pos_tri));
        let o_norm_z = bin.len();
        bin.extend_from_slice(bytemuck::cast_slice(&norm_z));
        let o_norm_y = bin.len();
        bin.extend_from_slice(bytemuck::cast_slice(&norm_y));
        let o_pos_strip = bin.len();
        bin.extend_from_slice(bytemuck::cast_slice(&pos_strip));
        let o_idx_tri = bin.len();
        bin.extend_from_slice(bytemuck::cast_slice(&idx_tri));

        let s = std::f32::consts::FRAC_1_SQRT_2;
        let json = format!(
            r#"{{
  "asset": {{"version": "2.0"}},
  "scene": 0,
  "scenes": [{{"nodes": [0, 1, 2]}}],
  "nodes": [
    {{"mesh": 0, "rotation": [0.0, {s}, 0.0, {s}], "scale": [1.5, 0.7, 2.0]}},
    {{"mesh": 0, "rotation": [0.0, 0.0, {s}, {s}], "scale": [-1.0, 1.5, 0.8]}},
    {{"mesh": 1}}
  ],
  "meshes": [
    {{"primitives": [{{"attributes": {{"POSITION": 0, "NORMAL": 1}}, "indices": 4}}]}},
    {{"primitives": [
      {{"attributes": {{"POSITION": 0, "NORMAL": 2}}, "indices": 4}},
      {{"attributes": {{"POSITION": 0}}, "indices": 4}},
      {{"attributes": {{"POSITION": 3}}, "mode": 5}}
    ]}}
  ],
  "buffers": [{{"byteLength": {}}}],
  "bufferViews": [
    {{"buffer": 0, "byteOffset": {o_pos_tri}, "byteLength": 36}},
    {{"buffer": 0, "byteOffset": {o_norm_z}, "byteLength": 36}},
    {{"buffer": 0, "byteOffset": {o_norm_y}, "byteLength": 36}},
    {{"buffer": 0, "byteOffset": {o_pos_strip}, "byteLength": 48}},
    {{"buffer": 0, "byteOffset": {o_idx_tri}, "byteLength": 12}}
  ],
  "accessors": [
    {{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0,0,0], "max": [1,1,0]}},
    {{"bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC3"}},
    {{"bufferView": 2, "componentType": 5126, "count": 3, "type": "VEC3"}},
    {{"bufferView": 3, "componentType": 5126, "count": 4, "type": "VEC3", "min": [4,0,0], "max": [5,1,0]}},
    {{"bufferView": 4, "componentType": 5125, "count": 3, "type": "SCALAR"}}
  ]
}}"#,
            bin.len()
        );

        let glb = build_minimal_glb(&json, &bin);
        let tmp = std::env::temp_dir().join("cluster_baker_rot_mirror_test.glb");
        std::fs::write(&tmp, &glb).expect("write test glb");
        let loaded = load_gltf_mesh(&tmp).expect("load test glb");
        let _ = std::fs::remove_file(&tmp);

        // 1 + 1 + 1 + 1 + 2 (strip) = 6 triangles
        assert_eq!(loaded.indices.len(), 18);

        let check_tri_aligned = |tri_idx: usize| {
            let i0 = loaded.indices[tri_idx * 3] as usize;
            let i1 = loaded.indices[tri_idx * 3 + 1] as usize;
            let i2 = loaded.indices[tri_idx * 3 + 2] as usize;
            let a = loaded.positions[i0];
            let b = loaded.positions[i1];
            let c = loaded.positions[i2];
            let ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
            let ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
            let gn = [
                ab[1] * ac[2] - ab[2] * ac[1],
                ab[2] * ac[0] - ab[0] * ac[2],
                ab[0] * ac[1] - ab[1] * ac[0],
            ];
            let gl = (gn[0] * gn[0] + gn[1] * gn[1] + gn[2] * gn[2]).sqrt();
            let gnu = [gn[0] / gl, gn[1] / gl, gn[2] / gl];
            let n = loaded.normals[i0];
            let dot = gnu[0] * n[0] + gnu[1] * n[1] + gnu[2] * n[2];
            assert!(
                dot > 0.999,
                "tri {tri_idx}: loaded normal {n:?} misaligned with geometric normal {gnu:?} (dot={dot})"
            );
        };

        // Node 0 (rotated + non-uniform scale): normal must point +X
        check_tri_aligned(0);
        assert!(loaded.normals[0][0] > 0.999);
        // Node 1 (mirrored + rotated): winding flipped AND normal matches geometric normal
        check_tri_aligned(1);
        // Node 2 prim 0: explicit authored custom normal [0, 1, 0] must NOT be overwritten by prim 1 lacking normals!
        let p0_v = loaded.indices[2 * 3] as usize;
        assert!(
            loaded.normals[p0_v][1] > 0.999,
            "authored normal was overwritten: {:?}",
            loaded.normals[p0_v]
        );
        // Node 2 prim 1 (missing normals): computed fallback normal matches +Z
        check_tri_aligned(3);
        // Node 2 prim 2 (TriangleStrip -> 2 tris): both tris have consistent outward +Z normal
        check_tri_aligned(4);
        check_tri_aligned(5);
    }

    #[test]
    fn unindexed_soup_welds_losslessly_and_uv_seams_stay_crack_free() {
        let base = generate_procedural_cliff(24, 314);
        // Unindexed triangle soup (every corner gets its own vertex index)
        let mut soup_pos = Vec::with_capacity(base.indices.len());
        let mut soup_norm = Vec::with_capacity(base.indices.len());
        let mut soup_uv = Vec::with_capacity(base.indices.len());
        let mut soup_idx = Vec::with_capacity(base.indices.len());
        for (k, &vi) in base.indices.iter().enumerate() {
            soup_pos.push(base.positions[vi as usize]);
            soup_norm.push(base.normals[vi as usize]);
            soup_uv.push(base.uvs[vi as usize]);
            soup_idx.push(k as u32);
        }
        let soup = crate::procedural::SourceMesh {
            positions: soup_pos,
            normals: soup_norm,
            uvs: soup_uv,
            indices: soup_idx,
            has_uvs: true,
            ..Default::default()
        };
        let (baked, stats) = bake_cmesh(&soup, &BakeConfig::default()).expect("bake soup");
        assert!(
            stats.dag_levels >= 5,
            "unindexed soup must weld & build deep DAG, got {} levels",
            stats.dag_levels
        );
        assert_eq!(
            stats.root_cluster_count, 1,
            "unindexed soup must collapse to 1 root cluster, got {}",
            stats.root_cluster_count
        );

        // Also test CmeshData::from_bytes on an UNALIGNED byte slice (offset +1)!
        let raw = baked.to_bytes();
        let mut unaligned = Vec::with_capacity(raw.len() + 1);
        unaligned.push(0xAA);
        unaligned.extend_from_slice(&raw);
        let parsed = CmeshData::from_bytes(&unaligned[1..]).expect("unaligned from_bytes");
        let summary = verify_random_cuts(&parsed, 40, 10, true, 0x5009_1234)
            .expect("welded unindexed soup must have 0 cracks");
        assert_eq!(summary.total_cracks, 0);

        // Invalid input guards: out-of-bounds index & NaN position return Err instead of panicking
        let mut bad_idx = generate_procedural_cliff(2, 1);
        bad_idx.indices[0] = 999_999;
        assert!(bake_cmesh(&bad_idx, &BakeConfig::default()).is_err());

        let mut bad_nan = generate_procedural_cliff(2, 1);
        bad_nan.positions[0][1] = f32::NAN;
        assert!(bake_cmesh(&bad_nan, &BakeConfig::default()).is_err());
    }

    #[test]
    fn split_uv_seams_and_hard_normal_creases_stay_crack_free() {
        let base = generate_procedural_cliff(24, 314);
        for (label, do_uv_seam, crease_mode) in [
            ("uv_seam_only", true, 0u8),
            ("hard_crease_only", false, 1u8),
            ("uv_and_crease", true, 1u8),
            ("all_flat_shaded", true, 2u8),
        ] {
            let mut positions = Vec::with_capacity(base.indices.len());
            let mut normals = Vec::with_capacity(base.indices.len());
            let mut uvs = Vec::with_capacity(base.indices.len());
            let mut indices = Vec::with_capacity(base.indices.len());

            for tri in base.indices.chunks_exact(3) {
                let p0 = base.positions[tri[0] as usize];
                let p1 = base.positions[tri[1] as usize];
                let p2 = base.positions[tri[2] as usize];
                let cx = (p0[0] + p1[0] + p2[0]) / 3.0;
                let cy = (p0[1] + p1[1] + p2[1]) / 3.0;

                let ab = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
                let ac = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
                let fn0 = [
                    ab[1] * ac[2] - ab[2] * ac[1],
                    ab[2] * ac[0] - ab[0] * ac[2],
                    ab[0] * ac[1] - ab[1] * ac[0],
                ];
                let fl = (fn0[0] * fn0[0] + fn0[1] * fn0[1] + fn0[2] * fn0[2]).sqrt().max(1e-8);
                let flat_n = [fn0[0] / fl, fn0[1] / fl, fn0[2] / fl];

                for &vi in tri {
                    let vi = vi as usize;
                    let id = positions.len() as u32;
                    positions.push(base.positions[vi]);
                    let use_flat = crease_mode == 2 || (crease_mode == 1 && cy > 6.5);
                    normals.push(if use_flat { flat_n } else { base.normals[vi] });
                    let buv = base.uvs[vi];
                    uvs.push(if do_uv_seam && cx < 0.0 {
                        [0.75 + buv[0] * 0.25, buv[1] + 1.5]
                    } else if do_uv_seam {
                        [buv[0] * 0.25, buv[1]]
                    } else {
                        buv
                    });
                    indices.push(id);
                }
            }

            let mesh = crate::procedural::SourceMesh {
                positions,
                normals,
                uvs,
                indices,
                has_uvs: true,
                ..Default::default()
            };
            let (baked, stats) =
                bake_cmesh(&mesh, &BakeConfig::default()).expect("bake seamed mesh");
            assert!(
                stats.dag_levels >= 4,
                "[{label}] expected deep DAG, got {} levels",
                stats.dag_levels
            );
            assert_eq!(
                stats.root_cluster_count, 1,
                "[{label}] expected collapse to 1 root cluster, got {}",
                stats.root_cluster_count
            );

            let parsed = CmeshData::from_bytes(&baked.to_bytes()).expect("round-trip seamed mesh");
            let leaf_cut: Vec<u32> = (0..parsed.clusters.len() as u32)
                .filter(|&i| parsed.clusters[i as usize].self_error == 0.0)
                .collect();
            let root_cut: Vec<u32> = (0..parsed.clusters.len() as u32)
                .filter(|&i| parsed.clusters[i as usize].parent_error >= 1e29)
                .collect();
            let leaf_rep = check_cut_topology(&parsed, &leaf_cut);
            let root_rep = check_cut_topology(&parsed, &root_cut);
            assert_eq!(
                leaf_rep.unmatched_edges, 0,
                "[{label}] leaf cut has unmatched edges"
            );
            assert_eq!(
                leaf_rep.odd_incidence_edges, 0,
                "[{label}] leaf cut has odd incidence edges"
            );
            assert_eq!(
                root_rep.unmatched_edges, 0,
                "[{label}] root cut has unmatched edges"
            );
            assert_eq!(
                root_rep.odd_incidence_edges, 0,
                "[{label}] root cut has odd incidence edges"
            );

            let summary = verify_random_cuts(&parsed, 75, 25, true, 0x5EA1_5EA1)
                .unwrap_or_else(|e| panic!("[{label}] crack test failed: {e}"));
            assert_eq!(summary.total_cuts, 100);
            assert_eq!(summary.total_cracks, 0);
            assert!(
                summary.distinct_dag_levels_seen >= 3,
                "[{label}] expected >=3 DAG levels exercised, got {}",
                summary.distinct_dag_levels_seen
            );
        }
    }

    #[test]
    fn open_creased_mesh_forced_terminal_seams_and_far_offset_stay_crack_free() {
        // 1. Open cliff wall with BOTH UV seams and hard flat-normal creases.
        let open_base = generate_procedural_open_cliff_wall(48, 48, 2026);
        let mut o_pos = Vec::with_capacity(open_base.indices.len());
        let mut o_norm = Vec::with_capacity(open_base.indices.len());
        let mut o_uv = Vec::with_capacity(open_base.indices.len());
        let mut o_idx = Vec::with_capacity(open_base.indices.len());
        for tri in open_base.indices.chunks_exact(3) {
            let p0 = open_base.positions[tri[0] as usize];
            let p1 = open_base.positions[tri[1] as usize];
            let p2 = open_base.positions[tri[2] as usize];
            let cx = (p0[0] + p1[0] + p2[0]) / 3.0;
            let cy = (p0[1] + p1[1] + p2[1]) / 3.0;
            let ab = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
            let ac = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
            let fn0 = [
                ab[1] * ac[2] - ab[2] * ac[1],
                ab[2] * ac[0] - ab[0] * ac[2],
                ab[0] * ac[1] - ab[1] * ac[0],
            ];
            let fl = (fn0[0] * fn0[0] + fn0[1] * fn0[1] + fn0[2] * fn0[2]).sqrt().max(1e-8);
            let flat_n = [fn0[0] / fl, fn0[1] / fl, fn0[2] / fl];
            for &vi in tri {
                let vi = vi as usize;
                let id = o_pos.len() as u32;
                o_pos.push(open_base.positions[vi]);
                o_norm.push(if cy > 7.0 { flat_n } else { open_base.normals[vi] });
                let buv = open_base.uvs[vi];
                o_uv.push(if cx < 0.0 { [buv[0] + 2.0, buv[1]] } else { buv });
                o_idx.push(id);
            }
        }
        let open_creased = crate::procedural::SourceMesh {
            positions: o_pos,
            normals: o_norm,
            uvs: o_uv,
            indices: o_idx,
            has_uvs: true,
            ..Default::default()
        };
        let (baked_open, open_stats) =
            bake_cmesh(&open_creased, &BakeConfig::default()).expect("bake open creased");
        assert!(open_stats.dag_levels >= 3);
        let parsed_open = CmeshData::from_bytes(&baked_open.to_bytes()).expect("parse open creased");
        let open_summary = verify_random_cuts(&parsed_open, 75, 25, false, 0x09E4_C9EA)
            .expect("open creased mesh must have 0 interior cracks");
        assert_eq!(open_summary.total_cracks, 0);

        // 2. Explicitly force early-terminal groups mixed with continuing neighbor groups via a
        // tight simplify_threshold so permanent_locked_pos is directly exercised on closed seams!
        let closed_base = generate_procedural_cliff(24, 777);
        let tight_cfg = BakeConfig {
            partition_size: 2,
            simplify_ratio: 0.5,
            simplify_threshold: 0.55,
            ..Default::default()
        };
        let (baked_tight, tight_stats) =
            bake_cmesh(&closed_base, &tight_cfg).expect("bake forced terminal seams");
        assert!(
            tight_stats.root_cluster_count > 1 && tight_stats.dag_levels >= 3,
            "expected mixed early-terminal roots (>1) and multi-level continuing groups, got roots={} levels={}",
            tight_stats.root_cluster_count,
            tight_stats.dag_levels
        );
        let parsed_tight = CmeshData::from_bytes(&baked_tight.to_bytes()).expect("parse tight");
        let tight_roots: Vec<u32> = (0..parsed_tight.clusters.len() as u32)
            .filter(|&i| parsed_tight.clusters[i as usize].parent_error >= 1e29)
            .collect();
        let tight_root_rep = check_cut_topology(&parsed_tight, &tight_roots);
        assert_eq!(tight_root_rep.unmatched_edges, 0);
        assert_eq!(tight_root_rep.odd_incidence_edges, 0);
        let tight_summary = verify_random_cuts(&parsed_tight, 75, 25, true, 0x7E43_14A1)
            .expect("forced early-terminal seams must remain 100% crack-free");
        assert_eq!(tight_summary.total_cracks, 0);

        // 3. Far-from-origin translated mesh (|aabb_min| >> extent_scale) to verify origin-relative
        // quantization avoids float cancellation during position remapping & simplification.
        let mut far_mesh = generate_procedural_cliff(16, 888);
        for p in &mut far_mesh.positions {
            p[0] += 100_000.0;
            p[1] -= 50_000.0;
            p[2] += 250_000.0;
        }
        let (baked_far, _) = bake_cmesh(&far_mesh, &BakeConfig::default()).expect("bake far mesh");
        let parsed_far = CmeshData::from_bytes(&baked_far.to_bytes()).expect("parse far mesh");
        let far_summary = verify_random_cuts(&parsed_far, 40, 10, true, 0xFA40_FF5E)
            .expect("far-from-origin mesh must remain crack-free");
        assert_eq!(far_summary.total_cracks, 0);
    }

    #[test]
    fn open_thin_bridge_multi_chart_uv_and_mixed_shells_prevent_pinches_and_cracks() {
        // 1. Flat-shaded open wall with two holes separated by a 1-quad thin bridge:
        // verifies Kind_Fringe collapses never introduce bowtie pinch vertices or non-manifold
        // open/inverted edges across 80 random cuts.
        let base = generate_procedural_open_cliff_wall(48, 48, 1234);
        let cols = 49usize;
        let mut positions = Vec::new();
        let mut normals = Vec::new();
        let mut uvs = Vec::new();
        let mut indices = Vec::new();
        for y in 0..48usize {
            for x in 0..48usize {
                let in_h1 = (16..22).contains(&x) && (20..26).contains(&y);
                let in_h2 = (23..29).contains(&x) && (20..26).contains(&y);
                if in_h1 || in_h2 {
                    continue;
                }
                let i00 = y * cols + x;
                let i10 = y * cols + x + 1;
                let i11 = (y + 1) * cols + x + 1;
                let i01 = (y + 1) * cols + x;
                for tri in [[i00, i10, i11], [i00, i11, i01]] {
                    let p0 = base.positions[tri[0]];
                    let p1 = base.positions[tri[1]];
                    let p2 = base.positions[tri[2]];
                    let ab = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
                    let ac = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
                    let fn0 = [
                        ab[1] * ac[2] - ab[2] * ac[1],
                        ab[2] * ac[0] - ab[0] * ac[2],
                        ab[0] * ac[1] - ab[1] * ac[0],
                    ];
                    let fl = (fn0[0] * fn0[0] + fn0[1] * fn0[1] + fn0[2] * fn0[2]).sqrt().max(1e-8);
                    let flat_n = [fn0[0] / fl, fn0[1] / fl, fn0[2] / fl];
                    for vi in tri {
                        let id = positions.len() as u32;
                        positions.push(base.positions[vi]);
                        normals.push(flat_n);
                        uvs.push(base.uvs[vi]);
                        indices.push(id);
                    }
                }
            }
        }
        let bridge_mesh = crate::procedural::SourceMesh {
            positions,
            normals,
            uvs,
            indices,
            has_uvs: true,
            ..Default::default()
        };
        let (baked_bridge, bridge_stats) =
            bake_cmesh(&bridge_mesh, &BakeConfig::default()).expect("bake thin bridge");
        assert!(bridge_stats.dag_levels >= 4);
        let parsed_bridge = CmeshData::from_bytes(&baked_bridge.to_bytes()).expect("parse bridge");
        for i in 0..80 {
            let cam = CutCamera::Perspective {
                cam_pos: [
                    (i as f32).cos() * (5.0 + i as f32 * 2.0),
                    7.0,
                    (i as f32).sin() * (5.0 + i as f32 * 2.0),
                ],
                z_near: 0.1,
                proj_scale: 900.0,
                tau: 0.3 + (i % 9) as f32 * 0.7,
                world_offset: [0.0; 3],
                scale: [1.0; 3],
            };
            let bvh = evaluate_cut_bvh4(&parsed_bridge, cam);
            assert_eq!(bvh, evaluate_cut_bruteforce(&parsed_bridge, cam));
            let mut edges: HashMap<([u32; 3], [u32; 3]), (i32, u32)> = HashMap::new();
            for &cid in &bvh {
                let c = &parsed_bridge.clusters[cid as usize];
                let v_off = c.vertex_offset as usize;
                let t_off = c.tri_byte_offset as usize;
                for t in 0..c.tri_count() {
                    let i0 = parsed_bridge.index_bytes[t_off + t * 3] as usize;
                    let i1 = parsed_bridge.index_bytes[t_off + t * 3 + 1] as usize;
                    let i2 = parsed_bridge.index_bytes[t_off + t * 3 + 2] as usize;
                    let q0 = unpack_pos_bits(parsed_bridge.vertices[v_off + i0].pos0, parsed_bridge.vertices[v_off + i0].pos1).0;
                    let q1 = unpack_pos_bits(parsed_bridge.vertices[v_off + i1].pos0, parsed_bridge.vertices[v_off + i1].pos1).0;
                    let q2 = unpack_pos_bits(parsed_bridge.vertices[v_off + i2].pos0, parsed_bridge.vertices[v_off + i2].pos1).0;
                    assert!(q0 != q1 && q1 != q2 && q2 != q0);
                    for (a, b) in [(q0, q1), (q1, q2), (q2, q0)] {
                        if a < b {
                            let e = edges.entry((a, b)).or_insert((0, 0));
                            e.0 += 1;
                            e.1 += 1;
                        } else {
                            let e = edges.entry((b, a)).or_insert((0, 0));
                            e.0 -= 1;
                            e.1 += 1;
                        }
                    }
                }
            }
            let mut bnd_adj: HashMap<[u32; 3], Vec<[u32; 3]>> = HashMap::new();
            for (&(a, b), &(signed, count)) in &edges {
                assert!(!(count == 2 && signed != 0), "cut {i}: inverted same-sign edge");
                assert!(!(count >= 3 && count % 2 == 1), "cut {i}: odd non-manifold edge");
                if signed != 0 {
                    bnd_adj.entry(a).or_default().push(b);
                    bnd_adj.entry(b).or_default().push(a);
                }
            }
            let pinches = bnd_adj.values().filter(|v| v.len() != 2).count();
            assert_eq!(pinches, 0, "cut {i}: boundary bowtie pinch detected!");
        }

        // 2. Mixed open wall + closed boulder co-partitioned in one mesh stays 100% crack-free.
        let mut mixed = generate_procedural_open_cliff_wall(36, 36, 777);
        let boulder = generate_procedural_cliff(16, 888);
        let base_v = mixed.positions.len() as u32;
        for p in &boulder.positions {
            mixed.positions.push([p[0] * 0.4, p[1] * 0.4 + 3.0, p[2] * 0.4 + 1.0]);
        }
        mixed.normals.extend_from_slice(&boulder.normals);
        mixed.uvs.extend_from_slice(&boulder.uvs);
        mixed.indices.extend(boulder.indices.iter().map(|&i| base_v + i));
        let (baked_mixed, _) = bake_cmesh(&mixed, &BakeConfig::default()).expect("bake mixed");
        let parsed_mixed = CmeshData::from_bytes(&baked_mixed.to_bytes()).expect("parse mixed");
        let mixed_summary = verify_random_cuts(&parsed_mixed, 40, 10, false, 0x9182_7364)
            .expect("mixed open+closed mesh must preserve single outer rim without cracking closed boulder");
        assert_eq!(mixed_summary.total_cracks, 0);

        // 3. Multi-chart 32-island UV atlas (smooth + creased) collapses cleanly with 0 cracks.
        let cliff = generate_procedural_cliff(24, 555);
        let mut p_pos = Vec::with_capacity(cliff.indices.len());
        let mut p_nrm = Vec::with_capacity(cliff.indices.len());
        let mut p_uv = Vec::with_capacity(cliff.indices.len());
        let mut p_idx = Vec::with_capacity(cliff.indices.len());
        for tri in cliff.indices.chunks_exact(3) {
            let p0 = cliff.positions[tri[0] as usize];
            let p1 = cliff.positions[tri[1] as usize];
            let p2 = cliff.positions[tri[2] as usize];
            let cx = (p0[0] + p1[0] + p2[0]) / 3.0;
            let cy = (p0[1] + p1[1] + p2[1]) / 3.0;
            let cz = (p0[2] + p1[2] + p2[2]) / 3.0;
            let bx = ((cx + 8.0) * 0.25).floor().clamp(0.0, 3.0);
            let by = ((cy + 2.0) * 0.25).floor().clamp(0.0, 3.0);
            let bz = if cz >= 0.0 { 1.0 } else { 0.0 };
            let ab = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
            let ac = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
            let fn0 = [
                ab[1] * ac[2] - ab[2] * ac[1],
                ab[2] * ac[0] - ab[0] * ac[2],
                ab[0] * ac[1] - ab[1] * ac[0],
            ];
            let fl = (fn0[0] * fn0[0] + fn0[1] * fn0[1] + fn0[2] * fn0[2]).sqrt().max(1e-8);
            let flat_n = [fn0[0] / fl, fn0[1] / fl, fn0[2] / fl];
            for &vi in tri {
                let vi = vi as usize;
                let id = p_pos.len() as u32;
                p_pos.push(cliff.positions[vi]);
                p_nrm.push(if cy > 6.5 { flat_n } else { cliff.normals[vi] });
                let buv = cliff.uvs[vi];
                p_uv.push([buv[0] * 0.2 + bx * 1.3 + bz * 5.0, buv[1] * 0.2 + by * 1.7]);
                p_idx.push(id);
            }
        }
        let multi_chart = crate::procedural::SourceMesh {
            positions: p_pos,
            normals: p_nrm,
            uvs: p_uv,
            indices: p_idx,
            has_uvs: true,
            ..Default::default()
        };
        let (baked_mc, mc_stats) =
            bake_cmesh(&multi_chart, &BakeConfig::default()).expect("bake multi-chart");
        assert!(mc_stats.dag_levels >= 4 && mc_stats.root_cluster_count == 1);
        let parsed_mc = CmeshData::from_bytes(&baked_mc.to_bytes()).expect("parse multi-chart");
        verify_random_cuts(&parsed_mc, 75, 25, true, 0xABCD_1234)
            .expect("multi-chart UV atlas with creases must have 0 cracks");
    }

    #[test]
    fn validates_bake_config_cmesh_integrity_and_small_scale_gltf_normals() {
        let base = generate_procedural_cliff(8, 1);

        // 1. Invalid BakeConfig values & extreme extent_scale return Err cleanly.
        for bad_cfg in [
            BakeConfig { partition_size: 1, simplify_ratio: 0.5, simplify_threshold: 0.85, ..Default::default() },
            BakeConfig { partition_size: 16, simplify_ratio: f32::NAN, simplify_threshold: 0.85, ..Default::default() },
            BakeConfig { partition_size: 16, simplify_ratio: 0.0, simplify_threshold: 0.85, ..Default::default() },
            BakeConfig { partition_size: 16, simplify_ratio: 1.0, simplify_threshold: 0.85, ..Default::default() },
            BakeConfig { partition_size: 16, simplify_ratio: 0.5, simplify_threshold: f32::NAN, ..Default::default() },
            BakeConfig { partition_size: 16, simplify_ratio: 0.5, simplify_threshold: 0.0, ..Default::default() },
            BakeConfig { partition_size: 16, simplify_ratio: 0.5, simplify_threshold: 1.5, ..Default::default() },
        ] {
            assert!(bake_cmesh(&base, &bad_cfg).is_err(), "expected Err for {bad_cfg:?}");
        }
        let mut huge = base.clone();
        for p in &mut huge.positions {
            p[0] *= 1e25;
            p[1] *= 1e25;
            p[2] *= 1e25;
        }
        assert!(bake_cmesh(&huge, &BakeConfig::default()).is_err());

        // 2. CmeshData::from_bytes rejects corrupted internal pointers, cycles, & header overlap.
        let (baked, _) = bake_cmesh(&base, &BakeConfig::default()).expect("bake");

        let mut bad_oob_node = baked.clone();
        bad_oob_node.bvh_nodes[0].child_refs[0] = 999_999;
        assert!(CmeshData::from_bytes(&bad_oob_node.to_bytes()).is_err());

        let mut bad_cycle = baked.clone();
        bad_cycle.bvh_nodes[0].child_refs[0] = 0;
        assert!(CmeshData::from_bytes(&bad_cycle.to_bytes()).is_err());

        let mut bad_leaf = baked.clone();
        bad_leaf.bvh_nodes[0].child_refs[0] = crate::format::encode_bvh_leaf(999_999, 10);
        assert!(CmeshData::from_bytes(&bad_leaf.to_bytes()).is_err());

        let mut bad_voff = baked.clone();
        bad_voff.clusters[0].vertex_offset = 999_999;
        assert!(CmeshData::from_bytes(&bad_voff.to_bytes()).is_err());

        let mut bad_toff = baked.clone();
        bad_toff.clusters[0].tri_byte_offset = 999_999;
        assert!(CmeshData::from_bytes(&bad_toff.to_bytes()).is_err());

        let mut bad_local_idx = baked.clone();
        let t0 = bad_local_idx.clusters[0].tri_byte_offset as usize;
        bad_local_idx.index_bytes[t0] = 250;
        assert!(CmeshData::from_bytes(&bad_local_idx.to_bytes()).is_err());

        let mut bad_err = baked.clone();
        bad_err.clusters[0].self_error = 10.0;
        bad_err.clusters[0].parent_error = 5.0;
        assert!(CmeshData::from_bytes(&bad_err.to_bytes()).is_err());

        let mut bad_header_overlap = baked.to_bytes();
        bad_header_overlap[0x30..0x34].copy_from_slice(&0u32.to_le_bytes());
        assert!(CmeshData::from_bytes(&bad_header_overlap).is_err());

        // 3. Scale-invariant glTF normal matrix preserves rotation & reflection even at scale 5e-5.
        let pos_tri: [[f32; 3]; 3] = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]];
        let norm_z: [[f32; 3]; 3] = [[0.0, 0.0, 1.0]; 3];
        let idx_tri: [u32; 3] = [0, 1, 2];
        let mut bin = Vec::new();
        let o_pos = bin.len();
        bin.extend_from_slice(bytemuck::cast_slice(&pos_tri));
        let o_nrm = bin.len();
        bin.extend_from_slice(bytemuck::cast_slice(&norm_z));
        let o_idx = bin.len();
        bin.extend_from_slice(bytemuck::cast_slice(&idx_tri));
        let s = std::f32::consts::FRAC_1_SQRT_2;
        let json = format!(
            r#"{{
  "asset": {{"version": "2.0"}},
  "scene": 0,
  "scenes": [{{"nodes": [0]}}],
  "nodes": [{{"mesh": 0, "rotation": [0.0, {s}, 0.0, {s}], "scale": [0.00005, 0.00005, 0.00005]}}],
  "meshes": [{{"primitives": [{{"attributes": {{"POSITION": 0, "NORMAL": 1}}, "indices": 2}}]}}],
  "buffers": [{{"byteLength": {}}}],
  "bufferViews": [
    {{"buffer": 0, "byteOffset": {o_pos}, "byteLength": 36}},
    {{"buffer": 0, "byteOffset": {o_nrm}, "byteLength": 36}},
    {{"buffer": 0, "byteOffset": {o_idx}, "byteLength": 12}}
  ],
  "accessors": [
    {{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0,0,0], "max": [1,1,0]}},
    {{"bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC3"}},
    {{"bufferView": 2, "componentType": 5125, "count": 3, "type": "SCALAR"}}
  ]
}}"#,
            bin.len()
        );
        let glb = build_minimal_glb(&json, &bin);
        let tmp = std::env::temp_dir().join("cluster_baker_small_scale_norm_test.glb");
        std::fs::write(&tmp, &glb).expect("write test glb");
        let loaded = load_gltf_mesh(&tmp).expect("load small scale glb");
        let _ = std::fs::remove_file(&tmp);
        assert!(
            loaded.normals[0][0] > 0.999,
            "expected rotated +X normal at scale 5e-5, got {:?}",
            loaded.normals[0]
        );
    }

    #[test]
    fn procedural_unit_rock_bounds_and_crack_free_cuts() {
        let unit = crate::procedural::generate_procedural_unit_rock(24, 77);
        assert_eq!(unit.indices.len(), 12 * 24 * 24 * 3);
        for p in &unit.positions {
            assert!(
                (-1.25..=1.25).contains(&p[0])
                    && (-0.55..=1.15).contains(&p[1])
                    && (-1.25..=1.25).contains(&p[2]),
                "unit rock vertex out of bounds: {p:?}"
            );
        }
        let (baked, stats) = bake_cmesh(&unit, &BakeConfig::default()).expect("bake unit rock");
        assert!(stats.dag_levels >= 3 && stats.root_cluster_count == 1);
        let parsed = CmeshData::from_bytes(&baked.to_bytes()).expect("parse unit rock cmesh");
        verify_random_cuts(&parsed, 50, 25, true, 0x7700_41C7)
            .expect("unit rock must have 0 cracks across 50 persp + 25 ortho cuts");
    }

    #[test]
    fn voxel_brick_and_prim_flags_round_trip_and_v1_compat() {
        use crate::format::{
            BONE_UNSKINNED, FLAG_HAS_BONES, FLAG_HAS_VOXELS, pack_oct_normal_8,
            pack_prim_flags_and_bone, unpack_oct_normal_8, unpack_prim_flags_and_bone,
        };

        for &(is_vox, sigma, dens, gloss, bone) in &[
            (false, 1.0, 1.0, 0.14, BONE_UNSKINNED),
            (true, 0.44, 0.85, 0.24, 0u16),
            (true, 0.98, 0.60, 0.14, 15u16),
            (true, 1.62, 0.40, 0.30, 255u16),
        ] {
            let packed = pack_prim_flags_and_bone(is_vox, sigma, dens, gloss, bone);
            let (dv, ds, dd, dg, db) = unpack_prim_flags_and_bone(packed);
            assert_eq!(dv, is_vox);
            assert!((ds - sigma).abs() < 0.015, "sigma mismatch: {ds} vs {sigma}");
            assert!((dd - dens).abs() < 0.08, "density mismatch: {dd} vs {dens}");
            assert!((dg - gloss).abs() < 0.025, "gloss mismatch: {dg} vs {gloss}");
            assert_eq!(db, bone);
        }

        // 8-bit per-axis octahedral normal round-trip (< 1.5 deg)
        for n in [
            [1.0f32, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 0.0, -1.0],
            [-0.57735, 0.57735, -0.57735],
            [0.35, -0.78, 0.52],
        ] {
            let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
            let nu = [n[0] / l, n[1] / l, n[2] / l];
            let dec = unpack_oct_normal_8(pack_oct_normal_8(nu));
            let dot = nu[0] * dec[0] + nu[1] * dec[1] + nu[2] * dec[2];
            assert!(dot > 0.998, "oct8 dot too low: {dot}");
        }

        // Plain v1 cliff produces 0 voxel bricks, lacks FLAG_HAS_VOXELS & FLAG_HAS_BONES
        let cliff = generate_procedural_cliff(8, 3);
        let (baked, _) = bake_cmesh(&cliff, &BakeConfig::default()).expect("bake v1 cliff");
        assert_eq!(baked.header.flags & (FLAG_HAS_VOXELS | FLAG_HAS_BONES), 0);
        assert!(baked.voxel_bricks.is_empty());
        assert!(baked.clusters.iter().all(|c| c.prim_flags_and_bone == 0));
    }

    #[test]
    fn sggx_microflake_fitting_distinguishes_oblate_isotropic_and_prolate_foliage() {
        use crate::procedural::{generate_procedural_broadleaf_bough, generate_procedural_pine_shoot};
        use crate::voxel::{FoliageTriangle, voxelize_triangles_into_brick};

        let extract_foliage = |mesh: &SourceMesh| -> Vec<FoliageTriangle> {
            let mut out = Vec::new();
            for (ti, tri) in mesh.indices.chunks_exact(3).enumerate() {
                if !mesh.tri_is_foliage[ti] {
                    continue;
                }
                let p0 = mesh.positions[tri[0] as usize];
                let p1 = mesh.positions[tri[1] as usize];
                let p2 = mesh.positions[tri[2] as usize];
                let e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
                let e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
                let cr = [
                    e1[1] * e2[2] - e1[2] * e2[1],
                    e1[2] * e2[0] - e1[0] * e2[2],
                    e1[0] * e2[1] - e1[1] * e2[0],
                ];
                let len = (cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2]).sqrt();
                let n = if len > 1e-8 { [cr[0] / len, cr[1] / len, cr[2] / len] } else { [0.0, 1.0, 0.0] };
                out.push(FoliageTriangle {
                    p0,
                    p1,
                    p2,
                    normal: n,
                    area: 0.5 * len,
                    albedo: mesh.tri_colors[ti],
                    material_id: mesh.tri_materials[ti],
                });
            }
            out
        };

        let shelf = generate_procedural_broadleaf_bough(16, 11, false);
        let pine = generate_procedural_pine_shoot(16, 22);
        let weep = generate_procedural_broadleaf_bough(16, 33, true);

        let b_shelf = voxelize_triangles_into_brick(&extract_foliage(&shelf)).expect("shelf brick");
        let b_pine = voxelize_triangles_into_brick(&extract_foliage(&pine)).expect("pine brick");
        let b_weep = voxelize_triangles_into_brick(&extract_foliage(&weep)).expect("weep brick");

        assert!(
            b_shelf.sigma_vert < 0.72,
            "horizontal broadleaf shelf should fit oblate sigmaVert < 0.72, got {}",
            b_shelf.sigma_vert
        );
        assert!(
            (0.82..=1.22).contains(&b_pine.sigma_vert),
            "3D pine needle tuft should fit near-isotropic sigmaVert in [0.82, 1.22], got {}",
            b_pine.sigma_vert
        );
        assert!(
            b_weep.sigma_vert > 1.25,
            "weeping curtain should fit prolate sigmaVert > 1.25, got {}",
            b_weep.sigma_vert
        );
        assert!(b_shelf.sigma_vert < b_pine.sigma_vert && b_pine.sigma_vert < b_weep.sigma_vert);
        assert!(b_shelf.occupied_count >= 4 && b_pine.occupied_count >= 8 && b_weep.occupied_count >= 8);
    }

    #[test]
    fn pine_shoot_foliage_100_random_cuts_zero_missing_volume_and_watertight_wood() {
        use crate::format::FLAG_HAS_VOXELS;
        use crate::procedural::generate_procedural_pine_shoot;

        let shoot = generate_procedural_pine_shoot(24, 42);
        let cfg = BakeConfig {
            voxelize_foliage: true,
            ..Default::default()
        };
        let (baked, stats) = bake_cmesh(&shoot, &cfg).expect("bake pine shoot");
        assert_ne!(baked.header.flags & FLAG_HAS_VOXELS, 0);
        assert!(stats.voxel_brick_count >= 4, "expected hierarchical voxel bricks, got {}", stats.voxel_brick_count);
        assert!(stats.foliage_tri_cluster_count >= 4);

        let bytes = baked.to_bytes();
        assert_eq!(bytes.len() % 16, 0);
        let parsed = CmeshData::from_bytes(&bytes).expect("round-trip pine shoot .cmesh");
        assert_eq!(parsed.voxel_bricks.len(), baked.voxel_bricks.len());

        let summary = verify_foliage_voxel_cuts(&parsed, &shoot, 75, 25, 0x91AE_5407)
            .expect("pine shoot 100 cuts must have 0 missing volume and 0 wood cracks");
        assert_eq!(summary.total_cuts, 100);
        assert_eq!(summary.missing_volume_triangles, 0);
        assert_eq!(summary.wood_unmatched_edges, 0);
        assert!(summary.cuts_with_foliage_tris > 0, "expected close cuts with 3D pine needles");
        assert!(summary.cuts_with_voxels > 0, "expected far cuts with 4x4x4 SGGX voxel bricks");
        assert!(summary.distinct_dag_levels_seen >= 3);
    }

    #[test]
    fn broadleaf_and_weeping_boughs_sggx_and_100_random_cuts_zero_missing_volume() {
        use crate::procedural::generate_procedural_broadleaf_bough;

        for &(weeping, seed, expect_oblate) in &[(false, 101u64, true), (true, 202u64, false)] {
            let bough = generate_procedural_broadleaf_bough(20, seed, weeping);
            let cfg = BakeConfig {
                voxelize_foliage: true,
                ..Default::default()
            };
            let (baked, stats) = bake_cmesh(&bough, &cfg).expect("bake bough");
            assert!(stats.voxel_brick_count >= 2);
            let parsed = CmeshData::from_bytes(&baked.to_bytes()).expect("round-trip bough");

            // Check root voxel brick preserves species SGGX signature
            let root_vox = parsed
                .clusters
                .iter()
                .find(|c| c.is_voxel() && c.parent_error >= 1e29)
                .expect("root voxel cluster");
            if expect_oblate {
                assert!(root_vox.sigma_vert() < 0.78, "broadleaf root sigmaVert = {}", root_vox.sigma_vert());
            } else {
                assert!(root_vox.sigma_vert() > 1.22, "weeping root sigmaVert = {}", root_vox.sigma_vert());
            }

            let summary = verify_foliage_voxel_cuts(&parsed, &bough, 75, 25, seed ^ 0xF011_A6E0)
                .expect("bough 100 cuts must have 0 missing volume");
            assert_eq!(summary.missing_volume_triangles, 0);
            assert_eq!(summary.wood_unmatched_edges, 0);
            assert!(summary.cuts_with_foliage_tris > 0 && summary.cuts_with_voxels > 0);
        }
    }

    #[test]
    fn skinned_tree_trunk_preserves_bone_assignments_and_zero_cracks() {
        use crate::format::{BONE_UNSKINNED, FLAG_HAS_BONES};
        use crate::procedural::generate_procedural_tree_trunk;

        let trunk = generate_procedural_tree_trunk(12, 77);
        let (baked, stats) = bake_cmesh(&trunk, &BakeConfig::default()).expect("bake skinned trunk");
        assert_ne!(baked.header.flags & FLAG_HAS_BONES, 0);
        assert!(stats.cluster_count >= 16);

        let parsed = CmeshData::from_bytes(&baked.to_bytes()).expect("round-trip skinned trunk");
        let bones_seen: HashSet<u16> = parsed
            .clusters
            .iter()
            .map(|c| c.bone_idx(parsed.header.flags))
            .collect();
        assert!(!bones_seen.contains(&BONE_UNSKINNED), "all trunk clusters should bind to bones 0..15");
        assert_eq!(bones_seen.len(), 16, "expected all 16 rig bones represented");

        let summary = verify_random_cuts(&parsed, 75, 25, true, 0xB0AE_78EE)
            .expect("skinned trunk must remain 100% watertight across all 100 cuts");
        assert_eq!(summary.total_cracks, 0);
    }

    #[test]
    fn auto_classifies_unannotated_foliage_and_rejects_malformed_voxel_cmesh() {
        use crate::format::{CLUSTER_FLAG_VOXEL, FLAG_HAS_VOXELS};
        use crate::procedural::{generate_procedural_pine_shoot, generate_procedural_tree_trunk};

        // Combine a watertight solid trunk (> 64 tris) with porous shoots, then strip all
        // tri_is_foliage / tri_materials / tri_bones / tri_colors to simulate an external .glb
        // tree baked with --voxelize-foliage.
        let trunk = generate_procedural_tree_trunk(8, 77);
        let shoot = generate_procedural_pine_shoot(18, 99);
        let base_v = trunk.positions.len() as u32;
        let mut unannotated = trunk;
        unannotated.positions.extend(shoot.positions.iter().map(|p| [p[0], p[1] + 3.5, p[2]]));
        unannotated.normals.extend_from_slice(&shoot.normals);
        unannotated.uvs.extend_from_slice(&shoot.uvs);
        unannotated.indices.extend(shoot.indices.iter().map(|&i| i + base_v));
        unannotated.tri_is_foliage.clear();
        unannotated.tri_materials.clear();
        unannotated.tri_bones.clear();
        unannotated.tri_colors.clear();

        let cfg = BakeConfig {
            voxelize_foliage: true,
            ..Default::default()
        };
        let (baked, stats) = bake_cmesh(&unannotated, &cfg).expect("auto-classify foliage bake");
        assert_ne!(baked.header.flags & FLAG_HAS_VOXELS, 0);
        assert!(stats.voxel_brick_count >= 2, "expected auto-classified foliage voxel bricks");
        let raw = baked.to_bytes();
        let parsed = CmeshData::from_bytes(&raw).expect("parse auto-classified cmesh");
        assert_eq!(parsed.voxel_bricks.len(), stats.voxel_brick_count);

        // Auto-classified unannotated external meshes must assign MAT_BROADLEAF to foliage
        // (never MAT_ROCK = 0) and MAT_BARK to watertight solid wood, and pass 100 random cuts!
        assert!(
            parsed.clusters.iter().any(|c| !c.is_voxel() && c.material_id() == crate::procedural::MAT_BARK),
            "expected solid woody trunk clusters to receive MAT_BARK"
        );
        assert!(
            parsed.clusters.iter().all(|c| c.material_id() != 0),
            "unannotated --voxelize-foliage mesh must not leave clusters on MAT_ROCK (0)"
        );
        assert!(
            parsed.clusters.iter().filter(|c| c.is_voxel()).all(|c| c.material_id() == crate::procedural::MAT_BROADLEAF),
            "auto-classified voxel bricks should receive MAT_BROADLEAF"
        );
        let auto_summary = verify_foliage_voxel_cuts(&parsed, &unannotated, 75, 25, 0xA070_F011)
            .expect("unannotated --voxelize-foliage 100 cuts must have 0 missing volume and 0 wood cracks");
        assert_eq!(auto_summary.missing_volume_triangles, 0);
        assert_eq!(auto_summary.wood_unmatched_edges, 0);
        assert!(auto_summary.cuts_with_foliage_tris > 0 && auto_summary.cuts_with_voxels > 0);

        // High custom foliage material_id (>= 8) must survive Level-0 tri & hierarchical voxel merging without clamping to 7
        let mut high_mat = generate_procedural_pine_shoot(14, 123);
        for (i, is_f) in high_mat.tri_is_foliage.iter().enumerate() {
            if *is_f {
                high_mat.tri_materials[i] = 12;
            }
        }
        let (hm_baked, _) = bake_cmesh(&high_mat, &cfg).expect("bake custom material_id=12 foliage");
        assert!(
            hm_baked.clusters.iter().filter(|c| c.is_voxel()).all(|c| c.material_id() == 12),
            "voxel bricks must preserve material_id >= 8 without clamping to 7"
        );
        assert!(
            hm_baked.clusters.iter().any(|c| !c.is_voxel() && c.material_id() == 12),
            "Level-0 foliage triangle clusters must preserve material_id >= 8"
        );

        // Reject corrupt voxel magic
        let mut bad_magic = raw.clone();
        let v_off = crate::format::align16(
            parsed.header.section_offsets[3] as usize + parsed.header.index_byte_count as usize,
        );
        bad_magic[v_off..v_off + 4].copy_from_slice(&0xDEAD_BEEFu32.to_le_bytes());
        assert!(CmeshData::from_bytes(&bad_magic).is_err());

        // Reject OOB voxel brick index
        let mut bad_idx = parsed.clone();
        if let Some(vc) = bad_idx.clusters.iter_mut().find(|c| c.is_voxel()) {
            vc.vertex_offset = 999_999;
        }
        assert!(CmeshData::from_bytes(&bad_idx.to_bytes()).is_err());

        // Reject empty occupancy brick
        let mut bad_empty = parsed.clone();
        bad_empty.voxel_bricks[0].occupancy_lo = 0;
        bad_empty.voxel_bricks[0].occupancy_hi = 0;
        assert!(CmeshData::from_bytes(&bad_empty.to_bytes()).is_err());

        // Reject non-positive voxel step
        let mut bad_step = parsed.clone();
        bad_step.voxel_bricks[0].origin_and_step[3] = 0.0;
        assert!(CmeshData::from_bytes(&bad_step.to_bytes()).is_err());

        // Reject CLUSTER_FLAG_VOXEL without FLAG_HAS_VOXELS
        let cliff = generate_procedural_cliff(4, 1);
        let (mut bad_flag, _) = bake_cmesh(&cliff, &BakeConfig::default()).expect("bake cliff");
        bad_flag.clusters[0].prim_flags_and_bone |= CLUSTER_FLAG_VOXEL;
        assert!(CmeshData::from_bytes(&bad_flag.to_bytes()).is_err());
    }

    #[test]
    fn four_rock_archetypes_bake_crack_free_and_remain_distinct() {
        let crag = crate::procedural::generate_procedural_unit_rock(24, 77);
        let erratic = crate::procedural::generate_procedural_unit_erratic(24, 101);
        let karst = crate::procedural::generate_procedural_unit_karst(24, 202);
        let basalt = crate::procedural::generate_procedural_unit_basalt(24, 303);

        let stats = [
            ("crag", &crag),
            ("erratic", &erratic),
            ("karst", &karst),
            ("basalt", &basalt),
        ];

        let mut mean_r = Vec::new();
        for (idx, (name, mesh)) in stats.iter().enumerate() {
            // Check unit coordinate space bounds
            for p in &mesh.positions {
                assert!(
                    p[0].is_finite() && p[1].is_finite() && p[2].is_finite(),
                    "{name}: non-finite vertex"
                );
                assert!(p[0].abs() <= 1.09 && p[1] >= -0.43 && p[1] <= 1.03 && p[2] >= -1.06 && p[2] <= 0.91,
                    "{name}: vertex out of unit rock bounds: {p:?}");
            }
            let r_avg = mesh
                .positions
                .iter()
                .map(|p| (p[0] * p[0] + p[1] * p[1] + p[2] * p[2]).sqrt())
                .sum::<f32>()
                / (mesh.positions.len() as f32);
            mean_r.push(r_avg);

            let (cmesh, bake_stats) =
                bake_cmesh(mesh, &BakeConfig::default()).expect("rock archetype bake");
            assert!(bake_stats.dag_levels >= 2, "{name}: expected multi-level DAG");
            let parsed = CmeshData::from_bytes(&cmesh.to_bytes()).expect("roundtrip rock cmesh");
            let summary = verify_random_cuts(&parsed, 75, 25, true, 0xABCD_0000 + (idx as u64))
                .expect("100 random cuts must have 0 cracks");
            assert_eq!(summary.total_cuts, 100);
            assert!(summary.distinct_dag_levels_seen >= 2);
        }

        // Compare pairwise vertex displacement RMS to verify the 4 shapes are genuinely distinct
        for a in 0..stats.len() {
            for b in (a + 1)..stats.len() {
                let pa = &stats[a].1.positions;
                let pb = &stats[b].1.positions;
                assert_eq!(pa.len(), pb.len());
                let rms = (pa
                    .iter()
                    .zip(pb.iter())
                    .map(|(x, y)| {
                        let dx = x[0] - y[0];
                        let dy = x[1] - y[1];
                        let dz = x[2] - y[2];
                        dx * dx + dy * dy + dz * dz
                    })
                    .sum::<f32>()
                    / (pa.len() as f32))
                    .sqrt();
                assert!(
                    rms > 0.08,
                    "{} and {} shapes too similar (rms={rms:.4})",
                    stats[a].0,
                    stats[b].0
                );
            }
        }
    }

    #[test]
    fn voxel_only_foliage_and_raw_mesh_round_trip_zero_missing_volume() {
        use crate::format::{FLAG_HAS_BONES, FLAG_HAS_VOXELS};
        use crate::procedural::generate_procedural_broadleaf_bough;
        use crate::raw_mesh::{
            RMESH_FLAG_HAS_TRI_META, RMESH_FLAG_HAS_UVS, RMESH_MAGIC, RMESH_VERSION,
            load_raw_mesh_bytes,
        };

        let mut bough = generate_procedural_broadleaf_bough(18, 42, false);
        // Strip wood triangles to test pure voxel-only crown .cmesh (0 vertices, 0 index bytes)
        let mut pure_foliage = SourceMesh {
            positions: bough.positions.clone(),
            normals: bough.normals.clone(),
            uvs: bough.uvs.iter().map(|_| [0.45f32, 0.5f32]).collect(),
            indices: Vec::new(),
            has_uvs: true,
            tri_materials: Vec::new(),
            tri_is_foliage: Vec::new(),
            tri_bones: Vec::new(),
            tri_colors: Vec::new(),
        };
        for (ti, tri) in bough.indices.chunks_exact(3).enumerate() {
            if !bough.tri_is_foliage[ti] {
                continue;
            }
            pure_foliage.indices.extend_from_slice(tri);
            pure_foliage.tri_materials.push(bough.tri_materials[ti]);
            pure_foliage.tri_is_foliage.push(true);
            pure_foliage.tri_bones.push((ti % 3 + 1) as u16);
            pure_foliage.tri_colors.push(bough.tri_colors[ti]);
        }
        bough = pure_foliage;

        // Serialize to .rmesh binary and parse back
        let vc = bough.positions.len() as u32;
        let tc = (bough.indices.len() / 3) as u32;
        let mut raw = Vec::new();
        raw.extend_from_slice(&RMESH_MAGIC.to_le_bytes());
        raw.extend_from_slice(&RMESH_VERSION.to_le_bytes());
        raw.extend_from_slice(&vc.to_le_bytes());
        raw.extend_from_slice(&tc.to_le_bytes());
        raw.extend_from_slice(&(RMESH_FLAG_HAS_UVS | RMESH_FLAG_HAS_TRI_META).to_le_bytes());
        raw.extend_from_slice(&0u32.to_le_bytes());
        for p in &bough.positions {
            for c in p {
                raw.extend_from_slice(&c.to_le_bytes());
            }
        }
        for n in &bough.normals {
            for c in n {
                raw.extend_from_slice(&c.to_le_bytes());
            }
        }
        for u in &bough.uvs {
            for c in u {
                raw.extend_from_slice(&c.to_le_bytes());
            }
        }
        for i in &bough.indices {
            raw.extend_from_slice(&i.to_le_bytes());
        }
        for m in &bough.tri_materials {
            raw.extend_from_slice(&m.to_le_bytes());
        }
        while raw.len() % 4 != 0 {
            raw.push(0);
        }
        for &f in &bough.tri_is_foliage {
            raw.push(if f { 1 } else { 0 });
        }
        while raw.len() % 4 != 0 {
            raw.push(0);
        }
        for b in &bough.tri_bones {
            raw.extend_from_slice(&b.to_le_bytes());
        }
        while raw.len() % 4 != 0 {
            raw.push(0);
        }
        for col in &bough.tri_colors {
            for c in col {
                raw.extend_from_slice(&c.to_le_bytes());
            }
        }

        let loaded = load_raw_mesh_bytes(&raw).expect("parse .rmesh");
        assert_eq!(loaded.indices.len(), bough.indices.len());
        assert_eq!(loaded.tri_bones.len(), tc as usize);

        let cfg = BakeConfig {
            voxelize_foliage: true,
            voxel_only_foliage: true,
            voxel_group_size: 4,
            voxel_leaf_group_size: 2,
            voxel_error_scale: 0.48,
            foliage_uv_crown_ao: true,
            ..Default::default()
        };
        let (baked, stats) = bake_cmesh(&loaded, &cfg).expect("bake voxel-only crown");
        assert_eq!(stats.vertex_count, 0, "voxel-only crown should emit 0 vertices");
        assert_eq!(stats.index_byte_count, 0, "voxel-only crown should emit 0 index bytes");
        assert_eq!(stats.foliage_tri_cluster_count, 0);
        assert!(stats.voxel_brick_count >= 6);
        assert_ne!(baked.header.flags & FLAG_HAS_VOXELS, 0);
        assert_ne!(baked.header.flags & FLAG_HAS_BONES, 0);

        let bytes = baked.to_bytes();
        let parsed = CmeshData::from_bytes(&bytes).expect("round-trip voxel-only .cmesh");
        assert_eq!(parsed.voxel_bricks.len(), stats.voxel_brick_count);

        let summary = verify_foliage_voxel_cuts(&parsed, &loaded, 75, 25, 0xC80A_1234)
            .expect("voxel-only crown 100 cuts must have 0 missing volume");
        assert_eq!(summary.missing_volume_triangles, 0);
        assert_eq!(summary.cuts_with_foliage_tris, 0);
        assert_eq!(summary.cuts_with_voxels, 100);
        assert!(summary.distinct_dag_levels_seen >= 2);
    }
}
