use std::collections::{BTreeMap, HashMap, HashSet};
use std::mem;
use std::ops::Range;

use meshopt::{
    PositionDataAdapter, RadiusDataAdapter, SimplifyOptions, SimplifyVertex, VertexDataAdapter,
};

use crate::format::{
    BONE_UNSKINNED, BVH_EMPTY_CHILD, Bvh4Node, CmeshData, CmeshHeader, ClusterDesc, FLAG_HAS_BONES,
    FLAG_HAS_UVS, FLAG_HAS_VOXELS, MAX_CLUSTER_TRIANGLES, MAX_CLUSTER_VERTICES, PackedVertex,
    QUANT_MAX_F32, ROOT_PARENT_ERROR, VoxelBrick, align4, dequantize_pos, encode_bvh_leaf,
    pack_cone, pack_counts_and_mat, pack_dag_level_and_group, pack_oct_normal, pack_pos_bits,
    pack_prim_flags_and_bone, pack_uv_f16, quantize_pos,
};
use crate::procedural::SourceMesh;
use crate::voxel::{
    BuiltVoxelBrick, FoliageTriangle, build_sparse_octree_leaf_bricks,
    merge_child_bricks_into_parent, merge_octree_child_bricks,
    voxelize_triangles_into_brick_ex,
};

const BVH_LEAF_MAX_CLUSTERS: usize = 16;

#[derive(Clone, Debug)]
pub struct BakeConfig {
    pub partition_size: usize,
    pub simplify_ratio: f32,
    pub simplify_threshold: f32,
    /// Enable separable foliage voxelization: solid manifold wood stays locked-border triangles,
    /// while porous/disconnected foliage transitions into `4x4x4` SGGX `VoxelBrick` clusters at coarse DAG levels.
    pub voxelize_foliage: bool,
    /// Emit foliage sub-DAGs starting directly at fine `4x4x4` SGGX `VoxelBrick` leaves (`self_error = 0`),
    /// skipping Level-0 leaf triangles for compact mid/far-field crown prototypes.
    pub voxel_only_foliage: bool,
    /// Target number of foliage clusters/bricks merged into each `4x4x4` parent brick (default `6`, non-SVO path).
    pub voxel_group_size: usize,
    /// Optional group size for Level-0 foliage meshlets entering leaf voxel bricks (`0` => auto: `voxel_group_size`, non-SVO path).
    pub voxel_leaf_group_size: usize,
    /// Scale multiplier converting `voxel_step` into geometric transition error (default `0.55` -> ~1.8 px voxels at tau=1).
    pub voxel_error_scale: f32,
    /// Target sparse-octree voxel grid resolution along the longest crown axis when `voxel_only_foliage` is set (`0` => default `24`).
    pub voxel_grid_res: usize,
    /// Read Cambium crown sky-AO (`uv.x`) and outward crown-lobe normals from foliage vertex attributes.
    pub foliage_uv_crown_ao: bool,
}

impl Default for BakeConfig {
    fn default() -> Self {
        Self {
            partition_size: 16,
            simplify_ratio: 0.5,
            simplify_threshold: 0.85,
            voxelize_foliage: false,
            voxel_only_foliage: false,
            voxel_group_size: 6,
            voxel_leaf_group_size: 0,
            voxel_error_scale: 0.55,
            voxel_grid_res: 0,
            foliage_uv_crown_ao: false,
        }
    }
}

#[derive(Clone, Debug)]
pub struct BakeStats {
    pub input_triangles: usize,
    pub valid_triangles: usize,
    pub total_dag_triangles: usize,
    pub dag_levels: usize,
    pub group_count: usize,
    pub cluster_count: usize,
    pub root_cluster_count: usize,
    pub bvh_node_count: usize,
    pub max_bvh_depth: u32,
    pub vertex_count: usize,
    pub index_byte_count: usize,
    pub voxel_cluster_count: usize,
    pub voxel_brick_count: usize,
    pub foliage_tri_cluster_count: usize,
}

struct GroupRecord {
    raw_sphere: [f32; 4],
    raw_error: f32,
    is_terminal: bool,
    cluster_range: Range<usize>,
}

struct FinalGroup {
    sphere: [f32; 4],
    error: f32,
}

struct RawCluster {
    group_id: usize,
    refined: i32,
    dag_level: u8,
    indices: Vec<u32>,
    cull_sphere: [f32; 4],
    packed_cone: u32,
    self_group_sphere: [f32; 4],
    parent_group_sphere: [f32; 4],
    self_error: f32,
    parent_error: f32,
    material_id: u16,
    bone_idx: u16,
    is_foliage_tri: bool,
    voxel_brick: Option<BuiltVoxelBrick>,
}

#[derive(Clone, Copy)]
struct SubtreeRef {
    child_ref: u32,
    sphere: [f32; 4],
    max_parent_error: f32,
    min_self_error: f32,
    /// Number of inner Bvh4Node hops below this reference (0 for a leaf slice).
    inner_depth: u32,
}

fn compute_enclosing_sphere(spheres: &[[f32; 4]]) -> [f32; 4] {
    assert!(!spheres.is_empty());
    if spheres.len() == 1 {
        let s = spheres[0];
        return [s[0], s[1], s[2], s[3] * (1.0 + 1e-5) + 1e-6];
    }
    let bytes = bytemuck::cast_slice(spheres);
    let pos_adapter = PositionDataAdapter {
        data: bytes,
        position_count: spheres.len(),
        position_stride: 16,
        position_offset: 0,
    };
    let rad_adapter = RadiusDataAdapter {
        data: bytes,
        radius_count: spheres.len(),
        radius_stride: 16,
        radius_offset: 12,
    };
    let s = meshopt::compute_sphere_bounds(pos_adapter, Some(rad_adapter));
    let c = s.center;
    let mut r = s.radius;
    for sp in spheres {
        let dx = sp[0] - c[0];
        let dy = sp[1] - c[1];
        let dz = sp[2] - c[2];
        let needed = (dx * dx + dy * dy + dz * dz).sqrt() + sp[3];
        if needed > r {
            r = needed;
        }
    }
    [c[0], c[1], c[2], r * (1.0 + 1e-5) + 1e-6]
}

fn expand_sphere_to_contain(mut host: [f32; 4], child: [f32; 4]) -> [f32; 4] {
    let dx = child[0] - host[0];
    let dy = child[1] - host[1];
    let dz = child[2] - host[2];
    let needed = (dx * dx + dy * dy + dz * dz).sqrt() + child[3];
    if needed > host[3] {
        host[3] = needed * (1.0 + 1e-5) + 1e-6;
    }
    host
}

fn build_level_bvh4(
    slice: &mut [usize],
    raw_clusters: &[RawCluster],
    ordered_clusters: &mut Vec<usize>,
    nodes: &mut Vec<Bvh4Node>,
) -> SubtreeRef {
    assert!(!slice.is_empty());
    if slice.len() <= BVH_LEAF_MAX_CLUSTERS {
        let first_cluster = ordered_clusters.len() as u32;
        let count = slice.len() as u32;
        let mut spheres = Vec::with_capacity(slice.len() * 3);
        let mut max_parent_error = 0.0f32;
        let mut min_self_error = f32::INFINITY;
        for &cid in slice.iter() {
            let c = &raw_clusters[cid];
            ordered_clusters.push(cid);
            spheres.push(c.cull_sphere);
            spheres.push(c.self_group_sphere);
            spheres.push(c.parent_group_sphere);
            max_parent_error = max_parent_error.max(c.parent_error);
            min_self_error = min_self_error.min(c.self_error);
        }
        let sphere = compute_enclosing_sphere(&spheres);
        return SubtreeRef {
            child_ref: encode_bvh_leaf(first_cluster, count),
            sphere,
            max_parent_error,
            min_self_error,
            inner_depth: 0,
        };
    }

    // Split along longest centroid axis into 2 halves, then split each half again => up to 4 children.
    let split_half = |arr: &mut [usize]| -> usize {
        let mut bmin = [f32::INFINITY; 3];
        let mut bmax = [f32::NEG_INFINITY; 3];
        for &cid in arr.iter() {
            let p = raw_clusters[cid].cull_sphere;
            for k in 0..3 {
                bmin[k] = bmin[k].min(p[k]);
                bmax[k] = bmax[k].max(p[k]);
            }
        }
        let ext = [bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]];
        let axis = if ext[0] >= ext[1] && ext[0] >= ext[2] {
            0
        } else if ext[1] >= ext[2] {
            1
        } else {
            2
        };
        let mid = arr.len() / 2;
        arr.select_nth_unstable_by(mid, |&a, &b| {
            let pa = raw_clusters[a].cull_sphere[axis];
            let pb = raw_clusters[b].cull_sphere[axis];
            pa.total_cmp(&pb).then_with(|| a.cmp(&b))
        });
        mid
    };

    let mid = split_half(slice);
    let (left, right) = slice.split_at_mut(mid);
    let mut children = Vec::with_capacity(4);

    if left.len() > BVH_LEAF_MAX_CLUSTERS {
        let lm = split_half(left);
        let (ll, lr) = left.split_at_mut(lm);
        children.push(build_level_bvh4(ll, raw_clusters, ordered_clusters, nodes));
        children.push(build_level_bvh4(lr, raw_clusters, ordered_clusters, nodes));
    } else if !left.is_empty() {
        children.push(build_level_bvh4(left, raw_clusters, ordered_clusters, nodes));
    }

    if right.len() > BVH_LEAF_MAX_CLUSTERS {
        let rm = split_half(right);
        let (rl, rr) = right.split_at_mut(rm);
        children.push(build_level_bvh4(rl, raw_clusters, ordered_clusters, nodes));
        children.push(build_level_bvh4(rr, raw_clusters, ordered_clusters, nodes));
    } else if !right.is_empty() {
        children.push(build_level_bvh4(right, raw_clusters, ordered_clusters, nodes));
    }

    make_inner_bvh4_node(&children, nodes)
}

fn make_inner_bvh4_node(children: &[SubtreeRef], nodes: &mut Vec<Bvh4Node>) -> SubtreeRef {
    assert!(!children.is_empty() && children.len() <= 4);
    let mut node = Bvh4Node {
        spheres: [[0.0; 4]; 4],
        max_parent_error: [0.0; 4],
        min_self_error: [ROOT_PARENT_ERROR; 4],
        child_refs: [BVH_EMPTY_CHILD; 4],
    };
    let mut child_spheres = Vec::with_capacity(children.len());
    let mut max_parent_error = 0.0f32;
    let mut min_self_error = f32::INFINITY;
    let mut max_child_depth = 0u32;

    for (i, ch) in children.iter().enumerate() {
        node.spheres[i] = ch.sphere;
        node.max_parent_error[i] = ch.max_parent_error;
        node.min_self_error[i] = ch.min_self_error;
        node.child_refs[i] = ch.child_ref;
        child_spheres.push(ch.sphere);
        max_parent_error = max_parent_error.max(ch.max_parent_error);
        min_self_error = min_self_error.min(ch.min_self_error);
        max_child_depth = max_child_depth.max(ch.inner_depth);
    }

    let node_idx = nodes.len() as u32;
    nodes.push(node);
    SubtreeRef {
        child_ref: node_idx,
        sphere: compute_enclosing_sphere(&child_spheres),
        max_parent_error,
        min_self_error,
        inner_depth: max_child_depth + 1,
    }
}

/// Builds a unified BVH4 rooted at node `0` across all DAG levels.
/// Returns `(bvh_nodes, ordered_cluster_indices, max_bvh_depth)`.
fn build_unified_bvh4(raw_clusters: &[RawCluster]) -> (Vec<Bvh4Node>, Vec<usize>, u32) {
    assert!(!raw_clusters.is_empty(), "cannot build BVH4 for empty cluster list");
    let max_level = raw_clusters.iter().map(|c| c.dag_level as usize).max().unwrap_or(0);

    let mut per_level: Vec<Vec<usize>> = vec![Vec::new(); max_level + 1];
    for (i, c) in raw_clusters.iter().enumerate() {
        per_level[c.dag_level as usize].push(i);
    }

    // Reserve slot 0 for the final root node so root is always at index 0.
    let mut nodes: Vec<Bvh4Node> = vec![Bvh4Node {
        spheres: [[0.0; 4]; 4],
        max_parent_error: [0.0; 4],
        min_self_error: [ROOT_PARENT_ERROR; 4],
        child_refs: [BVH_EMPTY_CHILD; 4],
    }];
    let mut ordered_clusters = Vec::with_capacity(raw_clusters.len());
    let mut frontier: Vec<SubtreeRef> = Vec::new();

    for mut level_ids in per_level {
        if level_ids.is_empty() {
            continue;
        }
        let root_ref = build_level_bvh4(&mut level_ids, raw_clusters, &mut ordered_clusters, &mut nodes);
        frontier.push(root_ref);
    }

    // Collapse frontier bottom-up in groups of 4 until <= 4 remain, then populate node 0!
    while frontier.len() > 4 {
        let mut next = Vec::with_capacity(frontier.len().div_ceil(4));
        for chunk in frontier.chunks(4) {
            next.push(make_inner_bvh4_node(chunk, &mut nodes));
        }
        frontier = next;
    }

    // Populate node 0 directly with the top-level frontier (1..=4 children).
    let mut root_node = Bvh4Node {
        spheres: [[0.0; 4]; 4],
        max_parent_error: [0.0; 4],
        min_self_error: [ROOT_PARENT_ERROR; 4],
        child_refs: [BVH_EMPTY_CHILD; 4],
    };
    let mut max_child_depth = 0u32;
    for (i, ch) in frontier.iter().enumerate() {
        root_node.spheres[i] = ch.sphere;
        root_node.max_parent_error[i] = ch.max_parent_error;
        root_node.min_self_error[i] = ch.min_self_error;
        root_node.child_refs[i] = ch.child_ref;
        max_child_depth = max_child_depth.max(ch.inner_depth);
    }
    nodes[0] = root_node;

    // max_bvh_depth = number of inner-node levels (1 when root node 0 directly holds leaf slices).
    let max_bvh_depth = max_child_depth + 1;
    assert_eq!(ordered_clusters.len(), raw_clusters.len());
    (nodes, ordered_clusters, max_bvh_depth)
}

struct WorkingCluster {
    refined: i32,
    indices: Vec<u32>,
    bounds_sphere: [f32; 4],
    bounds_error: f32,
}

const MIN_CLUSTER_TRIANGLES: usize = 32;

fn compute_mesh_cluster_bounds(
    indices: &[u32],
    local_pos_adapter: &VertexDataAdapter<'_>,
    welded_quant: &[[u32; 3]],
    aabb_min: [f32; 3],
    extent_scale: f32,
) -> ([f32; 4], u32) {
    let bounds = meshopt::compute_cluster_bounds(indices, local_pos_adapter);
    let center = [
        bounds.center[0] + aabb_min[0],
        bounds.center[1] + aabb_min[1],
        bounds.center[2] + aabb_min[2],
    ];
    let mut radius = bounds.radius;
    for &vi in indices {
        let p = dequantize_pos(welded_quant[vi as usize], aabb_min, extent_scale);
        let dx = p[0] - center[0];
        let dy = p[1] - center[1];
        let dz = p[2] - center[2];
        let dist = (dx * dx + dy * dy + dz * dz).sqrt();
        if dist > radius {
            radius = dist;
        }
    }
    let sphere = [center[0], center[1], center[2], radius];
    let packed_cone = pack_cone(bounds.cone_axis_s8, bounds.cone_cutoff_s8);
    (sphere, packed_cone)
}

fn clusterize_indices(
    indices: &[u32],
    local_pos_adapter: &VertexDataAdapter<'_>,
    refined: i32,
) -> Vec<WorkingCluster> {
    if indices.is_empty() {
        return Vec::new();
    }
    let meshlets = meshopt::build_meshlets_flex(
        indices,
        local_pos_adapter,
        MAX_CLUSTER_VERTICES,
        MIN_CLUSTER_TRIANGLES,
        MAX_CLUSTER_TRIANGLES,
        0.0,
        2.0,
    );
    let mut out = Vec::with_capacity(meshlets.len());
    for m in meshlets.iter() {
        if m.triangles.is_empty() {
            continue;
        }
        let mut verts = m.vertices.to_vec();
        let mut tris = m.triangles.to_vec();
        meshopt::optimize_meshlet_level(&mut verts, &mut tris, 1);
        let global_indices: Vec<u32> = tris.iter().map(|&li| verts[li as usize]).collect();
        out.push(WorkingCluster {
            refined,
            indices: global_indices,
            bounds_sphere: [0.0; 4],
            bounds_error: 0.0,
        });
    }
    out
}

fn partition_clusters_into_groups(
    clusters: &mut Vec<WorkingCluster>,
    pos_remap: &[u32],
    local_pos_adapter: &VertexDataAdapter<'_>,
    partition_size: usize,
) -> Result<Vec<usize>, String> {
    if clusters.len() <= partition_size {
        return Ok(vec![0, clusters.len()]);
    }

    let total_indices: usize = clusters.iter().map(|c| c.indices.len()).sum();
    let mut cluster_counts = Vec::with_capacity(clusters.len());
    let mut flat_remapped = Vec::with_capacity(total_indices);
    for c in clusters.iter() {
        cluster_counts.push(c.indices.len() as u32);
        for &vi in &c.indices {
            flat_remapped.push(pos_remap[vi as usize]);
        }
    }

    let mut cluster_part = vec![0u32; clusters.len()];
    let partition_count = meshopt::partition_clusters_with_positions(
        &mut cluster_part,
        &flat_remapped,
        &cluster_counts,
        local_pos_adapter,
        partition_size,
    );

    // Spatial sort of partitions for cache-friendly DAG locality (matching clusterlod.h).
    if partition_count > 1 {
        let mut part_points = vec![[0.0f32; 3]; partition_count];
        for (i, c) in clusters.iter().enumerate() {
            part_points[cluster_part[i] as usize] = [
                c.bounds_sphere[0],
                c.bounds_sphere[1],
                c.bounds_sphere[2],
            ];
        }
        let part_adapter = VertexDataAdapter::new(
            bytemuck::cast_slice(&part_points),
            mem::size_of::<[f32; 3]>(),
            0,
        )
        .map_err(|e| format!("failed to construct partition sort adapter: {e:?}"))?;
        let part_remap = meshopt::spatial_sort_remap(&part_adapter);
        for pid in &mut cluster_part {
            *pid = part_remap[*pid as usize];
        }
    }

    let mut offsets = vec![0usize; partition_count + 1];
    for &pid in &cluster_part {
        offsets[pid as usize + 1] += 1;
    }
    for i in 1..=partition_count {
        offsets[i] += offsets[i - 1];
    }

    let mut write = offsets[..partition_count].to_vec();
    let mut ordered: Vec<Option<WorkingCluster>> = (0..clusters.len()).map(|_| None).collect();
    for (cluster, pid) in clusters.drain(..).zip(cluster_part) {
        let dst = write[pid as usize];
        write[pid as usize] += 1;
        ordered[dst] = Some(cluster);
    }
    clusters.extend(ordered.into_iter().flatten());
    Ok(offsets)
}

struct BoundarySummary {
    components: usize,
    pinch_vertices: usize,
    anomalous_edges: usize,
    vertices: HashSet<u32>,
}

fn summarize_boundary(edges: &[(u32, u32, i32, u32)]) -> BoundarySummary {
    if edges.is_empty() {
        return BoundarySummary {
            components: 0,
            pinch_vertices: 0,
            anomalous_edges: 0,
            vertices: HashSet::new(),
        };
    }
    let mut adj: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut degree: HashMap<u32, (u32, u32)> = HashMap::new();
    let mut anomalous_edges = 0usize;

    for &(lo, hi, signed, count) in edges {
        if (count == 2 && signed != 0) || (count >= 3 && (count & 1) != 0) || signed.abs() > 1 {
            anomalous_edges += 1;
        }
        adj.entry(lo).or_default().push(hi);
        adj.entry(hi).or_default().push(lo);
        if signed > 0 {
            let mult = signed as u32;
            degree.entry(lo).or_default().1 += mult;
            degree.entry(hi).or_default().0 += mult;
        } else if signed < 0 {
            let mult = (-signed) as u32;
            degree.entry(hi).or_default().1 += mult;
            degree.entry(lo).or_default().0 += mult;
        } else {
            degree.entry(lo).or_default().0 += 1;
            degree.entry(lo).or_default().1 += 1;
            degree.entry(hi).or_default().0 += 1;
            degree.entry(hi).or_default().1 += 1;
        }
    }

    let pinch_vertices = degree
        .values()
        .filter(|&&(indeg, outdeg)| indeg != 1 || outdeg != 1)
        .count();

    let mut visited: HashSet<u32> = HashSet::with_capacity(adj.len());
    let mut components = 0usize;
    let mut stack = Vec::new();
    for &start in adj.keys() {
        if visited.insert(start) {
            components += 1;
            stack.push(start);
            while let Some(u) = stack.pop() {
                if let Some(nbs) = adj.get(&u) {
                    for &v in nbs {
                        if visited.insert(v) {
                            stack.push(v);
                        }
                    }
                }
            }
        }
    }

    BoundarySummary {
        components,
        pinch_vertices,
        anomalous_edges,
        vertices: visited,
    }
}

/// Verifies that simplifying `merged` into `simplified` preserves exact 21-bit quantized topology:
/// 1. Non-empty triangle list with zero degenerate triangles in quantized position space.
/// 2. Every edge between two locked positions has identical net signed orientation and mod-2
///    incidence in `merged` and `simplified` (guaranteeing 0 cracks across active & terminal seams).
/// 3. For closed groups (no unlocked open edges in `merged`), `simplified` also has 0 unlocked open
///    or odd-incidence edges (guaranteeing 0 interior cracks/holes).
/// 4. For open-rim / mixed groups, `simplified` introduces no new disconnected boundary components,
///    no new boundary pinch/bowtie vertices, no new anomalous non-manifold open/inverted edges, and
///    exposes no previously-interior vertex onto the boundary.
fn preserves_group_boundary(
    merged: &[u32],
    simplified: &[u32],
    pos_remap: &[u32],
    is_locked_pos: &[bool],
    scratch: &mut Vec<(u64, u8)>,
) -> bool {
    if simplified.is_empty() || !simplified.len().is_multiple_of(3) {
        return false;
    }
    scratch.clear();
    scratch.reserve(merged.len() + simplified.len());

    for tri in merged.chunks_exact(3) {
        let p0 = pos_remap[tri[0] as usize];
        let p1 = pos_remap[tri[1] as usize];
        let p2 = pos_remap[tri[2] as usize];
        for (a, b) in [(p0, p1), (p1, p2), (p2, p0)] {
            if a == b {
                continue;
            }
            if a < b {
                scratch.push((((a as u64) << 32) | (b as u64), 0));
            } else {
                scratch.push((((b as u64) << 32) | (a as u64), 1));
            }
        }
    }

    for tri in simplified.chunks_exact(3) {
        let p0 = pos_remap[tri[0] as usize];
        let p1 = pos_remap[tri[1] as usize];
        let p2 = pos_remap[tri[2] as usize];
        if p0 == p1 || p1 == p2 || p2 == p0 {
            return false;
        }
        for (a, b) in [(p0, p1), (p1, p2), (p2, p0)] {
            if a < b {
                scratch.push((((a as u64) << 32) | (b as u64), 2));
            } else {
                scratch.push((((b as u64) << 32) | (a as u64), 3));
            }
        }
    }

    scratch.sort_unstable_by_key(|&(key, _)| key);

    let mut merged_has_unlocked_open = false;
    let mut simp_has_unlocked_open = false;

    let mut idx = 0;
    while idx < scratch.len() {
        let key = scratch[idx].0;
        let mut m_signed = 0i32;
        let mut m_count = 0u32;
        let mut s_signed = 0i32;
        let mut s_count = 0u32;
        while idx < scratch.len() && scratch[idx].0 == key {
            match scratch[idx].1 {
                0 => {
                    m_signed += 1;
                    m_count += 1;
                }
                1 => {
                    m_signed -= 1;
                    m_count += 1;
                }
                2 => {
                    s_signed += 1;
                    s_count += 1;
                }
                _ => {
                    s_signed -= 1;
                    s_count += 1;
                }
            }
            idx += 1;
        }

        let lo = (key >> 32) as u32;
        let hi = (key & 0xFFFF_FFFF) as u32;
        let both_locked = is_locked_pos[lo as usize] && is_locked_pos[hi as usize];
        let m_open = m_signed != 0 || (m_count & 1) != 0;
        let s_open = s_signed != 0 || (s_count & 1) != 0;

        if both_locked {
            if m_signed != s_signed || (m_count & 1) != (s_count & 1) {
                return false;
            }
        } else {
            if m_open {
                merged_has_unlocked_open = true;
            }
            if s_open {
                simp_has_unlocked_open = true;
            }
        }
    }

    if !merged_has_unlocked_open {
        return !simp_has_unlocked_open;
    }

    // Open-rim / mixed group: verify no new boundary components, pinch vertices, non-manifold
    // open/inverted edges, or newly exposed interior boundary vertices were introduced.
    let mut merged_boundary_edges = Vec::new();
    let mut simp_boundary_edges = Vec::new();
    let mut idx = 0;
    while idx < scratch.len() {
        let key = scratch[idx].0;
        let mut m_signed = 0i32;
        let mut m_count = 0u32;
        let mut s_signed = 0i32;
        let mut s_count = 0u32;
        while idx < scratch.len() && scratch[idx].0 == key {
            match scratch[idx].1 {
                0 => {
                    m_signed += 1;
                    m_count += 1;
                }
                1 => {
                    m_signed -= 1;
                    m_count += 1;
                }
                2 => {
                    s_signed += 1;
                    s_count += 1;
                }
                _ => {
                    s_signed -= 1;
                    s_count += 1;
                }
            }
            idx += 1;
        }
        let lo = (key >> 32) as u32;
        let hi = (key & 0xFFFF_FFFF) as u32;
        if m_signed != 0 || (m_count & 1) != 0 {
            merged_boundary_edges.push((lo, hi, m_signed, m_count));
        }
        if s_signed != 0 || (s_count & 1) != 0 {
            simp_boundary_edges.push((lo, hi, s_signed, s_count));
        }
    }

    let ms = summarize_boundary(&merged_boundary_edges);
    let ss = summarize_boundary(&simp_boundary_edges);
    ss.components > 0
        && ss.components <= ms.components
        && ss.pinch_vertices <= ms.pinch_vertices
        && ss.anomalous_edges <= ms.anomalous_edges
        && ss.vertices.iter().all(|v| ms.vertices.contains(v))
}

/// Automatic connected-component classifier for external `.glb` foliage meshes baked with `--voxelize-foliage`:
/// separates small/open porous leaf & needle components from large watertight woody trunks/branches.
pub(crate) fn classify_porous_foliage_tris(clean_indices: &[u32], pos_remap: &[u32]) -> Vec<bool> {
    let tri_count = clean_indices.len() / 3;
    if tri_count == 0 {
        return Vec::new();
    }
    let v_count = pos_remap.len();
    let mut parent: Vec<u32> = (0..v_count as u32).collect();
    fn find(parent: &mut [u32], mut x: u32) -> u32 {
        while parent[x as usize] != x {
            let p = parent[x as usize];
            parent[x as usize] = parent[p as usize];
            x = p;
        }
        x
    }
    fn union(parent: &mut [u32], a: u32, b: u32) {
        let ra = find(parent, a);
        let rb = find(parent, b);
        if ra != rb {
            parent[rb as usize] = ra;
        }
    }

    let mut edge_counts: HashMap<(u32, u32), u32> = HashMap::with_capacity(clean_indices.len());
    for tri in clean_indices.chunks_exact(3) {
        let a = pos_remap[tri[0] as usize];
        let b = pos_remap[tri[1] as usize];
        let c = pos_remap[tri[2] as usize];
        union(&mut parent, a, b);
        union(&mut parent, b, c);
        for (u, v) in [(a, b), (b, c), (c, a)] {
            let key = if u < v { (u, v) } else { (v, u) };
            *edge_counts.entry(key).or_insert(0) += 1;
        }
    }

    // Per-component (tri_count, total_edges, boundary_edges)
    let mut comp_stats: HashMap<u32, (usize, usize, usize)> = HashMap::new();
    for tri in clean_indices.chunks_exact(3) {
        let a = pos_remap[tri[0] as usize];
        let b = pos_remap[tri[1] as usize];
        let c = pos_remap[tri[2] as usize];
        let root = find(&mut parent, a);
        let st = comp_stats.entry(root).or_insert((0, 0, 0));
        st.0 += 1;
        for (u, v) in [(a, b), (b, c), (c, a)] {
            let key = if u < v { (u, v) } else { (v, u) };
            st.1 += 1;
            if edge_counts.get(&key).copied().unwrap_or(0) == 1 {
                st.2 += 1;
            }
        }
    }

    let mut is_foliage = vec![false; tri_count];
    for (ti, tri) in clean_indices.chunks_exact(3).enumerate() {
        let root = find(&mut parent, pos_remap[tri[0] as usize]);
        let &(c_tris, c_edges, c_open) = comp_stats.get(&root).unwrap_or(&(0, 1, 0));
        if c_tris <= 64 || c_open * 3 > c_edges {
            is_foliage[ti] = true;
        }
    }
    is_foliage
}

struct WorkingVoxelCluster {
    refined: i32,
    brick: BuiltVoxelBrick,
    bounds_sphere: [f32; 4],
    bounds_error: f32,
}

fn spatial_sort_centers(centers: &[[f32; 3]]) -> Result<Vec<usize>, String> {
    if centers.len() <= 1 {
        return Ok((0..centers.len()).collect());
    }
    let adapter = VertexDataAdapter::new(
        bytemuck::cast_slice(centers),
        mem::size_of::<[f32; 3]>(),
        0,
    )
    .map_err(|e| format!("failed to construct spatial sort adapter: {e:?}"))?;
    let remap = meshopt::spatial_sort_remap(&adapter);
    let mut order = vec![0usize; centers.len()];
    for (src_idx, &dst_idx) in remap.iter().enumerate() {
        order[dst_idx as usize] = src_idx;
    }
    Ok(order)
}

#[inline]
fn canonical_tri_u32(a: u32, b: u32, c: u32) -> (u32, u32, u32) {
    if a <= b && a <= c {
        (a, b, c)
    } else if b <= a && b <= c {
        (b, c, a)
    } else {
        (c, a, b)
    }
}

#[allow(clippy::too_many_arguments)]
fn build_foliage_voxel_subdag(
    foliage_tri_indices: &[usize],
    clean_indices: &[u32],
    clean_mats: &[u16],
    clean_colors: &[[f32; 3]],
    local_pos_adapter: &VertexDataAdapter<'_>,
    welded_quant: &[[u32; 3]],
    attrs: &[f32],
    aabb_min: [f32; 3],
    extent_scale: f32,
    bone_idx: u16,
    bake_cfg: &BakeConfig,
    groups: &mut Vec<GroupRecord>,
    raw_clusters: &mut Vec<RawCluster>,
) -> Result<(), String> {
    if foliage_tri_indices.is_empty() {
        return Ok(());
    }

    let voxel_err_scale = bake_cfg.voxel_error_scale.max(0.05);
    let err_eps = 1e-6 * extent_scale;
    let degenerate_cone = pack_cone([0, 0, 0], 127);

    // Fast path for `--voxel-only-foliage`: build a strictly disjoint, uniform-step Sparse Voxel Octree
    // of `4x4x4` SGGX bricks anchored on `aabb_min`, with exact 2x2x2 parent merges (zero brick overlap,
    // zero giant outlier cells, and 100% centroid coverage across every LOD cut).
    if bake_cfg.voxel_only_foliage {
        let mut all_tris: Vec<FoliageTriangle> = Vec::with_capacity(foliage_tri_indices.len());
        let mut all_crown_ao: Vec<f32> = Vec::new();
        let mut all_macro_n: Vec<[f32; 3]> = Vec::new();
        for &ti in foliage_tri_indices {
            let i0 = clean_indices[ti * 3];
            let i1 = clean_indices[ti * 3 + 1];
            let i2 = clean_indices[ti * 3 + 2];
            let p0 = dequantize_pos(welded_quant[i0 as usize], aabb_min, extent_scale);
            let p1 = dequantize_pos(welded_quant[i1 as usize], aabb_min, extent_scale);
            let p2 = dequantize_pos(welded_quant[i2 as usize], aabb_min, extent_scale);
            let e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
            let e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
            let cr = [
                e1[1] * e2[2] - e1[2] * e2[1],
                e1[2] * e2[0] - e1[0] * e2[2],
                e1[0] * e2[1] - e1[1] * e2[0],
            ];
            let len = (cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2]).sqrt();
            let area = 0.5 * len;
            let normal = if len > 1e-10 {
                [cr[0] / len, cr[1] / len, cr[2] / len]
            } else {
                [0.0, 1.0, 0.0]
            };
            if bake_cfg.foliage_uv_crown_ao {
                let a0 = (i0 as usize) * 5;
                let a1 = (i1 as usize) * 5;
                let a2 = (i2 as usize) * 5;
                let ao = ((attrs[a0 + 3] + attrs[a1 + 3] + attrs[a2 + 3]) / 3.0).clamp(0.05, 1.0);
                let mn = [
                    attrs[a0] + attrs[a1] + attrs[a2],
                    attrs[a0 + 1] + attrs[a1 + 1] + attrs[a2 + 1],
                    attrs[a0 + 2] + attrs[a1 + 2] + attrs[a2 + 2],
                ];
                all_crown_ao.push(ao);
                all_macro_n.push(mn);
            }
            all_tris.push(FoliageTriangle {
                p0,
                p1,
                p2,
                normal,
                area,
                albedo: clean_colors[ti],
                material_id: clean_mats[ti],
            });
        }

        let grid_res = if bake_cfg.voxel_grid_res > 0 {
            bake_cfg.voxel_grid_res.max(8)
        } else {
            24
        };
        let mut cur_step = (extent_scale * 1.005 / (grid_res as f32)).max(1e-5);
        let leaf_map = build_sparse_octree_leaf_bricks(
            &all_tris,
            if bake_cfg.foliage_uv_crown_ao { Some(&all_crown_ao) } else { None },
            if bake_cfg.foliage_uv_crown_ao { Some(&all_macro_n) } else { None },
            aabb_min,
            cur_step,
        );
        if leaf_map.is_empty() {
            return Ok(());
        }

        let mut active: BTreeMap<(i32, i32, i32), WorkingVoxelCluster> = BTreeMap::new();
        for (coord, brick) in leaf_map {
            let sph = brick.cull_sphere;
            active.insert(
                coord,
                WorkingVoxelCluster {
                    refined: -1,
                    brick,
                    bounds_sphere: sph,
                    bounds_error: 0.0,
                },
            );
        }

        let mut depth: u32 = 0;
        while active.len() > 1 {
            let parent_step = cur_step * 2.0;
            let mut by_parent: BTreeMap<(i32, i32, i32), Vec<((i32, i32, i32), WorkingVoxelCluster)>> =
                BTreeMap::new();
            for (coord, wc) in active {
                let pcoord = (coord.0.div_euclid(2), coord.1.div_euclid(2), coord.2.div_euclid(2));
                by_parent.entry(pcoord).or_default().push((coord, wc));
            }

            let depth_u8 = depth.min(255) as u8;
            let mut next_active: BTreeMap<(i32, i32, i32), WorkingVoxelCluster> = BTreeMap::new();
            for (pcoord, children) in by_parent {
                let child_refs: Vec<((i32, i32, i32), &BuiltVoxelBrick)> = children
                    .iter()
                    .map(|(c, wc)| (*c, &wc.brick))
                    .collect();
                let Some(parent_brick) =
                    merge_octree_child_bricks(&child_refs, aabb_min, pcoord, parent_step)
                else {
                    continue;
                };
                let mut g_spheres: Vec<[f32; 4]> = Vec::with_capacity(children.len() + 1);
                let mut prev_err = 0.0f32;
                for (_, ch) in &children {
                    g_spheres.push(ch.bounds_sphere);
                    prev_err = prev_err.max(ch.bounds_error);
                }
                g_spheres.push(parent_brick.cull_sphere);
                let merged_sphere = compute_enclosing_sphere(&g_spheres);
                let step_err = parent_step * voxel_err_scale;
                let parent_err = prev_err.max(step_err).max(prev_err * (1.0 + 1e-4) + err_eps);

                let group_id = groups.len();
                let start = raw_clusters.len();
                for (_, ch) in children {
                    let mat_id = ch.brick.material_id;
                    let cull_sphere = ch.brick.cull_sphere;
                    raw_clusters.push(RawCluster {
                        group_id,
                        refined: ch.refined,
                        dag_level: depth_u8,
                        indices: Vec::new(),
                        cull_sphere,
                        packed_cone: degenerate_cone,
                        self_group_sphere: [0.0; 4],
                        parent_group_sphere: [0.0; 4],
                        self_error: 0.0,
                        parent_error: 0.0,
                        material_id: mat_id,
                        bone_idx,
                        is_foliage_tri: false,
                        voxel_brick: Some(ch.brick),
                    });
                }
                let end = raw_clusters.len();
                groups.push(GroupRecord {
                    raw_sphere: merged_sphere,
                    raw_error: parent_err,
                    is_terminal: false,
                    cluster_range: start..end,
                });

                next_active.insert(
                    pcoord,
                    WorkingVoxelCluster {
                        refined: group_id as i32,
                        brick: parent_brick,
                        bounds_sphere: merged_sphere,
                        bounds_error: parent_err,
                    },
                );
            }
            active = next_active;
            cur_step = parent_step;
            depth += 1;
        }

        if let Some((_, root_v)) = active.into_iter().next() {
            let depth_u8 = depth.min(255) as u8;
            let group_id = groups.len();
            let start = raw_clusters.len();
            let mat_id = root_v.brick.material_id;
            let cull_sphere = root_v.brick.cull_sphere;
            raw_clusters.push(RawCluster {
                group_id,
                refined: root_v.refined,
                dag_level: depth_u8,
                indices: Vec::new(),
                cull_sphere,
                packed_cone: degenerate_cone,
                self_group_sphere: [0.0; 4],
                parent_group_sphere: [0.0; 4],
                self_error: 0.0,
                parent_error: 0.0,
                material_id: mat_id,
                bone_idx,
                is_foliage_tri: false,
                voxel_brick: Some(root_v.brick),
            });
            let end = raw_clusters.len();
            groups.push(GroupRecord {
                raw_sphere: root_v.bounds_sphere,
                raw_error: ROOT_PARENT_ERROR,
                is_terminal: true,
                cluster_range: start..end,
            });
        }
        return Ok(());
    }

    // Build flat index buffer for this foliage bucket & lookup from triangle vertex triplet -> source tri metadata
    let mut flat_indices = Vec::with_capacity(foliage_tri_indices.len() * 3);
    let mut tri_meta_map: HashMap<(u32, u32, u32), (u16, [f32; 3])> =
        HashMap::with_capacity(foliage_tri_indices.len());
    for &ti in foliage_tri_indices {
        let i0 = clean_indices[ti * 3];
        let i1 = clean_indices[ti * 3 + 1];
        let i2 = clean_indices[ti * 3 + 2];
        flat_indices.extend_from_slice(&[i0, i1, i2]);
        tri_meta_map.insert(canonical_tri_u32(i0, i1, i2), (clean_mats[ti], clean_colors[ti]));
    }

    // Level 0: Fine 3D foliage triangles (needle/leaf meshlets, self_error = 0.0)
    let mut level0 = clusterize_indices(&flat_indices, local_pos_adapter, -1);
    if level0.is_empty() {
        return Ok(());
    }
    for c in &mut level0 {
        let (sphere, _) = compute_mesh_cluster_bounds(
            &c.indices,
            local_pos_adapter,
            welded_quant,
            aabb_min,
            extent_scale,
        );
        c.bounds_sphere = sphere;
        c.bounds_error = 0.0;
    }

    // Spatially sort Level-0 foliage clusters so adjacent needles/leaves merge into tight 4x4x4 bricks
    let centers: Vec<[f32; 3]> = level0
        .iter()
        .map(|c| [c.bounds_sphere[0], c.bounds_sphere[1], c.bounds_sphere[2]])
        .collect();
    let order = spatial_sort_centers(&centers)?;
    let ordered_l0: Vec<WorkingCluster> = order
        .into_iter()
        .map(|idx| WorkingCluster {
            refined: level0[idx].refined,
            indices: std::mem::take(&mut level0[idx].indices),
            bounds_sphere: level0[idx].bounds_sphere,
            bounds_error: level0[idx].bounds_error,
        })
        .collect();

    let group_sz = bake_cfg.voxel_group_size.max(2);
    let leaf_group_sz = if bake_cfg.voxel_leaf_group_size > 0 {
        bake_cfg.voxel_leaf_group_size
    } else {
        group_sz
    };
    let voxel_err_scale = bake_cfg.voxel_error_scale.max(0.05);
    let err_eps = 1e-6 * extent_scale;

    let mut active_voxels: Vec<WorkingVoxelCluster> = Vec::new();
    for chunk in ordered_l0.chunks(leaf_group_sz) {
        let mut group_tris: Vec<FoliageTriangle> = Vec::new();
        let mut group_crown_ao: Vec<f32> = Vec::new();
        let mut group_macro_n: Vec<[f32; 3]> = Vec::new();
        let mut group_spheres: Vec<[f32; 4]> = Vec::with_capacity(chunk.len() + 1);
        let mut wc_dominant_mats: Vec<u16> = Vec::with_capacity(chunk.len());

        for wc in chunk {
            group_spheres.push(wc.bounds_sphere);
            let mut wc_mat_counts: BTreeMap<u16, usize> = BTreeMap::new();
            for tri in wc.indices.chunks_exact(3) {
                let p0 = dequantize_pos(welded_quant[tri[0] as usize], aabb_min, extent_scale);
                let p1 = dequantize_pos(welded_quant[tri[1] as usize], aabb_min, extent_scale);
                let p2 = dequantize_pos(welded_quant[tri[2] as usize], aabb_min, extent_scale);
                let e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
                let e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
                let cr = [
                    e1[1] * e2[2] - e1[2] * e2[1],
                    e1[2] * e2[0] - e1[0] * e2[2],
                    e1[0] * e2[1] - e1[1] * e2[0],
                ];
                let len = (cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2]).sqrt();
                let area = 0.5 * len;
                let normal = if len > 1e-10 {
                    [cr[0] / len, cr[1] / len, cr[2] / len]
                } else {
                    [0.0, 1.0, 0.0]
                };
                let (mat_id, albedo) = tri_meta_map
                    .get(&canonical_tri_u32(tri[0], tri[1], tri[2]))
                    .copied()
                    .unwrap_or((2, [0.12, 0.25, 0.07]));
                *wc_mat_counts.entry(mat_id).or_insert(0) += 1;
                if bake_cfg.foliage_uv_crown_ao {
                    let a0 = (tri[0] as usize) * 5;
                    let a1 = (tri[1] as usize) * 5;
                    let a2 = (tri[2] as usize) * 5;
                    let ao = ((attrs[a0 + 3] + attrs[a1 + 3] + attrs[a2 + 3]) / 3.0).clamp(0.05, 1.0);
                    let mn = [
                        attrs[a0] + attrs[a1] + attrs[a2],
                        attrs[a0 + 1] + attrs[a1 + 1] + attrs[a2 + 1],
                        attrs[a0 + 2] + attrs[a1 + 2] + attrs[a2 + 2],
                    ];
                    group_crown_ao.push(ao);
                    group_macro_n.push(mn);
                }
                group_tris.push(FoliageTriangle {
                    p0,
                    p1,
                    p2,
                    normal,
                    area,
                    albedo,
                    material_id: mat_id,
                });
            }
            let wc_dom = wc_mat_counts
                .iter()
                .max_by_key(|&(_, &cnt)| cnt)
                .map(|(&m, _)| m)
                .unwrap_or(2);
            wc_dominant_mats.push(wc_dom);
        }

        let Some(built) = voxelize_triangles_into_brick_ex(
            &group_tris,
            if bake_cfg.foliage_uv_crown_ao { Some(&group_crown_ao) } else { None },
            if bake_cfg.foliage_uv_crown_ao { Some(&group_macro_n) } else { None },
        ) else {
            continue;
        };

        group_spheres.push(built.cull_sphere);
        let merged_sphere = compute_enclosing_sphere(&group_spheres);
        let voxel_err = (built.brick.origin_and_step[3] * voxel_err_scale).max(err_eps);

        // Emit Level-0 foliage triangle group pointing upward to this VoxelBrick
        let group_id = groups.len();
        let start = raw_clusters.len();
        for (wc, &wc_mat) in chunk.iter().zip(wc_dominant_mats.iter()) {
            let (cull_sphere, packed_cone) = compute_mesh_cluster_bounds(
                &wc.indices,
                local_pos_adapter,
                welded_quant,
                aabb_min,
                extent_scale,
            );
            raw_clusters.push(RawCluster {
                group_id,
                refined: -1,
                dag_level: 0,
                indices: wc.indices.clone(),
                cull_sphere,
                packed_cone,
                self_group_sphere: [0.0; 4],
                parent_group_sphere: [0.0; 4],
                self_error: 0.0,
                parent_error: 0.0,
                material_id: wc_mat,
                bone_idx,
                is_foliage_tri: true,
                voxel_brick: None,
            });
        }
        let end = raw_clusters.len();
        groups.push(GroupRecord {
            raw_sphere: merged_sphere,
            raw_error: voxel_err,
            is_terminal: false,
            cluster_range: start..end,
        });

        active_voxels.push(WorkingVoxelCluster {
            refined: group_id as i32,
            brick: built,
            bounds_sphere: merged_sphere,
            bounds_error: voxel_err,
        });
    }

    // Coarser Voxel-to-Voxel hierarchy: merge spatial groups of 4x4x4 bricks up to 1 root brick!
    let mut depth: u32 = 1;
    let degenerate_cone = pack_cone([0, 0, 0], 127);

    while active_voxels.len() > 1 {
        let v_centers: Vec<[f32; 3]> = active_voxels
            .iter()
            .map(|v| [v.brick.cull_sphere[0], v.brick.cull_sphere[1], v.brick.cull_sphere[2]])
            .collect();
        let v_order = spatial_sort_centers(&v_centers)?;
        let mut sorted_voxels: Vec<Option<WorkingVoxelCluster>> =
            active_voxels.into_iter().map(Some).collect();
        let ordered_v: Vec<WorkingVoxelCluster> = v_order
            .into_iter()
            .filter_map(|i| sorted_voxels[i].take())
            .collect();

        let depth_u8 = depth.min(255) as u8;
        let mut next_voxels: Vec<WorkingVoxelCluster> = Vec::new();

        for chunk in ordered_v.chunks(group_sz) {
            let child_refs: Vec<&BuiltVoxelBrick> = chunk.iter().map(|v| &v.brick).collect();
            let Some(parent_brick) = merge_child_bricks_into_parent(&child_refs) else {
                continue;
            };
            let mut g_spheres: Vec<[f32; 4]> = Vec::with_capacity(chunk.len() + 1);
            let mut prev_err = 0.0f32;
            for ch in chunk {
                g_spheres.push(ch.bounds_sphere);
                prev_err = prev_err.max(ch.bounds_error);
            }
            g_spheres.push(parent_brick.cull_sphere);
            let merged_sphere = compute_enclosing_sphere(&g_spheres);
            let step_err = parent_brick.brick.origin_and_step[3] * voxel_err_scale;
            let parent_err = prev_err.max(step_err).max(prev_err * (1.0 + 1e-4) + err_eps);

            let group_id = groups.len();
            let start = raw_clusters.len();
            for ch in chunk {
                let mat_id = ch.brick.material_id;
                let cull_sphere = ch.brick.cull_sphere;
                raw_clusters.push(RawCluster {
                    group_id,
                    refined: ch.refined,
                    dag_level: depth_u8,
                    indices: Vec::new(),
                    cull_sphere,
                    packed_cone: degenerate_cone,
                    self_group_sphere: [0.0; 4],
                    parent_group_sphere: [0.0; 4],
                    self_error: 0.0,
                    parent_error: 0.0,
                    material_id: mat_id,
                    bone_idx,
                    is_foliage_tri: false,
                    voxel_brick: Some(ch.brick.clone()),
                });
            }
            let end = raw_clusters.len();
            groups.push(GroupRecord {
                raw_sphere: merged_sphere,
                raw_error: parent_err,
                is_terminal: false,
                cluster_range: start..end,
            });

            next_voxels.push(WorkingVoxelCluster {
                refined: group_id as i32,
                brick: parent_brick,
                bounds_sphere: merged_sphere,
                bounds_error: parent_err,
            });
        }

        active_voxels = next_voxels;
        depth += 1;
    }

    if let Some(root_v) = active_voxels.pop() {
        let depth_u8 = depth.min(255) as u8;
        let group_id = groups.len();
        let start = raw_clusters.len();
        let mat_id = root_v.brick.material_id;
        let cull_sphere = root_v.brick.cull_sphere;
        raw_clusters.push(RawCluster {
            group_id,
            refined: root_v.refined,
            dag_level: depth_u8,
            indices: Vec::new(),
            cull_sphere,
            packed_cone: degenerate_cone,
            self_group_sphere: [0.0; 4],
            parent_group_sphere: [0.0; 4],
            self_error: 0.0,
            parent_error: 0.0,
            material_id: mat_id,
            bone_idx,
            is_foliage_tri: false,
            voxel_brick: Some(root_v.brick),
        });
        let end = raw_clusters.len();
        groups.push(GroupRecord {
            raw_sphere: root_v.bounds_sphere,
            raw_error: ROOT_PARENT_ERROR,
            is_terminal: true,
            cluster_range: start..end,
        });
    }

    Ok(())
}

pub fn bake_cmesh(source: &SourceMesh, bake_cfg: &BakeConfig) -> Result<(CmeshData, BakeStats), String> {
    if bake_cfg.partition_size < 2 {
        return Err(format!(
            "invalid BakeConfig::partition_size {} (must be >= 2)",
            bake_cfg.partition_size
        ));
    }
    if !bake_cfg.simplify_ratio.is_finite()
        || bake_cfg.simplify_ratio <= 0.0
        || bake_cfg.simplify_ratio >= 1.0
    {
        return Err(format!(
            "invalid BakeConfig::simplify_ratio {} (must be finite and in (0, 1))",
            bake_cfg.simplify_ratio
        ));
    }
    if !bake_cfg.simplify_threshold.is_finite()
        || bake_cfg.simplify_threshold <= 0.0
        || bake_cfg.simplify_threshold > 1.0
    {
        return Err(format!(
            "invalid BakeConfig::simplify_threshold {} (must be finite and in (0, 1])",
            bake_cfg.simplify_threshold
        ));
    }
    if source.indices.len() < 3 || !source.indices.len().is_multiple_of(3) {
        return Err(format!("invalid triangle index count: {}", source.indices.len()));
    }
    let src_v_count = source.positions.len();
    if source.normals.len() != src_v_count || source.uvs.len() != src_v_count {
        return Err(format!(
            "attribute length mismatch: positions={}, normals={}, uvs={}",
            src_v_count,
            source.normals.len(),
            source.uvs.len()
        ));
    }
    let input_triangles = source.indices.len() / 3;

    // 1. Validate indices & finite positions, and compute mesh AABB over referenced vertices.
    let mut aabb_min = [f32::INFINITY; 3];
    let mut aabb_max = [f32::NEG_INFINITY; 3];
    for &idx in &source.indices {
        let vi = idx as usize;
        if vi >= src_v_count {
            return Err(format!("vertex index {vi} out of bounds (len {src_v_count})"));
        }
        let p = source.positions[vi];
        if !p[0].is_finite() || !p[1].is_finite() || !p[2].is_finite() {
            return Err(format!("non-finite vertex position at index {vi}: {p:?}"));
        }
        for k in 0..3 {
            aabb_min[k] = aabb_min[k].min(p[k]);
            aabb_max[k] = aabb_max[k].max(p[k]);
        }
    }
    let extent_scale = (aabb_max[0] - aabb_min[0])
        .max(aabb_max[1] - aabb_min[1])
        .max(aabb_max[2] - aabb_min[2])
        .max(1e-6);
    if !extent_scale.is_finite() || extent_scale > 1.0e24 {
        return Err(format!(
            "mesh extent_scale {extent_scale} exceeds supported f32 error-bound range (<= 1e24)"
        ));
    }
    let quant_step = extent_scale / QUANT_MAX_F32;

    // 2. Quantize every vertex onto the mesh-global 21-bit grid and losslessly weld vertices with
    // bit-identical packed (pos, normal_oct, uv_f16) BEFORE DAG construction.
    // Origin-relative `local_positions` (`q * quant_step`) are strictly injective for all 21-bit
    // coordinates, preventing float cancellation when `|aabb_min| >> extent_scale`.
    let mut weld_map: HashMap<([u32; 3], u32, u32), u32> = HashMap::with_capacity(src_v_count);
    let mut src_to_welded: Vec<u32> = vec![u32::MAX; src_v_count];
    let mut welded_quant: Vec<[u32; 3]> = Vec::with_capacity(src_v_count);
    let mut local_positions: Vec<[f32; 3]> = Vec::with_capacity(src_v_count);
    let mut welded_normal_oct: Vec<u32> = Vec::with_capacity(src_v_count);
    let mut welded_uv_f16: Vec<u32> = Vec::with_capacity(src_v_count);
    let mut attrs: Vec<f32> = Vec::with_capacity(src_v_count * 5);

    let has_tri_mats = source.tri_materials.len() == input_triangles;
    let has_tri_foliage = source.tri_is_foliage.len() == input_triangles;
    let has_tri_bones = source.tri_bones.len() == input_triangles;
    let has_tri_colors = source.tri_colors.len() == input_triangles;

    let mut clean_indices = Vec::with_capacity(source.indices.len());
    let mut clean_mats: Vec<u16> = Vec::with_capacity(input_triangles);
    let mut clean_foliage: Vec<bool> = Vec::with_capacity(input_triangles);
    let mut clean_bones: Vec<u16> = Vec::with_capacity(input_triangles);
    let mut clean_colors: Vec<[f32; 3]> = Vec::with_capacity(input_triangles);

    for (ti, tri) in source.indices.chunks_exact(3).enumerate() {
        let mut wtri = [0u32; 3];
        let mut qtri = [[0u32; 3]; 3];
        for k in 0..3 {
            let vi = tri[k] as usize;
            let wid = if src_to_welded[vi] != u32::MAX {
                src_to_welded[vi]
            } else {
                let q = quantize_pos(source.positions[vi], aabb_min, extent_scale);
                let raw_n = source.normals[vi];
                let n = if raw_n[0].is_finite() && raw_n[1].is_finite() && raw_n[2].is_finite() {
                    let nl = (raw_n[0] * raw_n[0] + raw_n[1] * raw_n[1] + raw_n[2] * raw_n[2]).sqrt();
                    if nl > 1e-8 {
                        [raw_n[0] / nl, raw_n[1] / nl, raw_n[2] / nl]
                    } else {
                        [0.0, 1.0, 0.0]
                    }
                } else {
                    [0.0, 1.0, 0.0]
                };
                let raw_uv = source.uvs[vi];
                let uv = if raw_uv[0].is_finite() && raw_uv[1].is_finite() {
                    raw_uv
                } else {
                    [0.0, 0.0]
                };
                let n_oct = pack_oct_normal(n);
                let uv_h = pack_uv_f16(uv);
                let key = (q, n_oct, uv_h);
                let id = *weld_map.entry(key).or_insert_with(|| {
                    let next_id = welded_quant.len() as u32;
                    welded_quant.push(q);
                    local_positions.push([
                        (q[0] as f32) * quant_step,
                        (q[1] as f32) * quant_step,
                        (q[2] as f32) * quant_step,
                    ]);
                    welded_normal_oct.push(n_oct);
                    welded_uv_f16.push(uv_h);
                    attrs.extend_from_slice(&[n[0], n[1], n[2], uv[0], uv[1]]);
                    next_id
                });
                src_to_welded[vi] = id;
                id
            };
            wtri[k] = wid;
            qtri[k] = welded_quant[wid as usize];
        }
        // Filter out triangles that collapse to degenerate on the 21-bit grid.
        if qtri[0] != qtri[1] && qtri[1] != qtri[2] && qtri[2] != qtri[0] {
            clean_indices.extend_from_slice(&wtri);
            clean_mats.push(if has_tri_mats { source.tri_materials[ti] } else { 0 });
            clean_foliage.push(if has_tri_foliage { source.tri_is_foliage[ti] } else { false });
            clean_bones.push(if has_tri_bones { source.tri_bones[ti] } else { BONE_UNSKINNED });
            clean_colors.push(if has_tri_colors { source.tri_colors[ti] } else { [0.12, 0.25, 0.07] });
        }
    }
    if clean_indices.is_empty() {
        return Err("all triangles collapsed after 21-bit quantization".to_string());
    }
    let valid_triangles = clean_indices.len() / 3;
    let welded_v_count = welded_quant.len();

    // Exact integer position-equivalence table mapping every wedge vertex to its canonical vertex.
    let mut pos_map: HashMap<[u32; 3], u32> = HashMap::with_capacity(welded_v_count);
    let mut pos_remap: Vec<u32> = Vec::with_capacity(welded_v_count);
    for (i, &q) in welded_quant.iter().enumerate() {
        let r = *pos_map.entry(q).or_insert(i as u32);
        pos_remap.push(r);
    }

    // Track canonical positions that carry a UV discontinuity and their wedge multiplicity so:
    // - Attempt 1 protects all UV seams + chart corners via SimplifyVertex::Protect.
    // - Attempt 2 (when 3+-wedge creased UV seams stall) protects smooth 2-wedge UV seams while
    //   letting 3+-wedge creased UV seams simplify cleanly as Kind_Complex.
    // - Attempt 3 relaxes UV Protect completely while keeping all group & terminal borders locked.
    let mut wedge_count = vec![0u32; welded_v_count];
    for &r in &pos_remap {
        wedge_count[r as usize] += 1;
    }
    let mut uv_seam_pos = vec![false; welded_v_count];
    let mut uv_smooth_seam_pos = vec![false; welded_v_count];
    let mut has_any_uv_seam = false;
    let mut has_mixed_creased_uv_seam = false;
    if source.has_uvs {
        for i in 0..welded_v_count {
            let r = pos_remap[i] as usize;
            if r != i && welded_uv_f16[i] != welded_uv_f16[r] {
                uv_seam_pos[r] = true;
                has_any_uv_seam = true;
            }
        }
        let mut any_2_wedge_uv = false;
        let mut any_3plus_wedge_uv = false;
        for r in 0..welded_v_count {
            if uv_seam_pos[r] {
                if wedge_count[r] <= 2 {
                    uv_smooth_seam_pos[r] = true;
                    any_2_wedge_uv = true;
                } else {
                    any_3plus_wedge_uv = true;
                }
            }
        }
        has_mixed_creased_uv_seam = any_2_wedge_uv && any_3plus_wedge_uv;
    }

    let attr_weights: [f32; 5] = if source.has_uvs {
        [0.25, 0.25, 0.25, 0.05, 0.05]
    } else {
        [0.25, 0.25, 0.25, 0.0, 0.0]
    };

    let local_pos_adapter = VertexDataAdapter::new(
        bytemuck::cast_slice(&local_positions),
        mem::size_of::<[f32; 3]>(),
        0,
    )
    .map_err(|e| format!("failed to construct VertexDataAdapter: {e:?}"))?;

    // 3. Separable DAG builder:
    //    - Partition solid wood/rock triangles by (bone_idx, material_id) -> locked-border triangle DAG
    //    - When `bake_cfg.voxelize_foliage` is set, route porous/disconnected foliage triangles
    //      by `bone_idx` -> Level-0 3D triangles transitioning to hierarchical 4x4x4 SGGX VoxelBricks.
    if bake_cfg.voxelize_foliage && !has_tri_foliage {
        clean_foliage = classify_porous_foliage_tris(&clean_indices, &pos_remap);
    }
    if bake_cfg.voxelize_foliage && !has_tri_mats {
        for ti in 0..valid_triangles {
            clean_mats[ti] = if clean_foliage[ti] {
                crate::procedural::MAT_BROADLEAF
            } else {
                crate::procedural::MAT_BARK
            };
        }
    }

    let mut solid_buckets: BTreeMap<(u16, u16), Vec<u32>> = BTreeMap::new();
    let mut foliage_buckets: BTreeMap<u16, Vec<usize>> = BTreeMap::new();
    for ti in 0..valid_triangles {
        let bone = clean_bones[ti];
        let mat = clean_mats[ti];
        if bake_cfg.voxelize_foliage && clean_foliage[ti] {
            foliage_buckets.entry(bone).or_default().push(ti);
        } else {
            let entry = solid_buckets.entry((bone, mat)).or_default();
            entry.extend_from_slice(&clean_indices[ti * 3..ti * 3 + 3]);
        }
    }

    let mut groups: Vec<GroupRecord> = Vec::new();
    let mut raw_clusters: Vec<RawCluster> = Vec::new();
    let mut permanent_locked_pos = vec![false; welded_v_count];
    let mut seen_group = vec![u32::MAX; welded_v_count];
    let mut is_locked_pos = vec![false; welded_v_count];
    let mut locks_boundary_only = vec![SimplifyVertex::None; welded_v_count];
    let mut locks_with_protect = vec![SimplifyVertex::None; welded_v_count];
    let mut locks_smooth_uv_protect = if has_mixed_creased_uv_seam {
        vec![SimplifyVertex::None; welded_v_count]
    } else {
        Vec::new()
    };
    let mut edge_scratch: Vec<(u64, u8)> = Vec::new();
    let mut merged: Vec<u32> = Vec::new();

    let simplify_opts = SimplifyOptions::Sparse
        | SimplifyOptions::ErrorAbsolute
        | SimplifyOptions::ErrorClamped
        | SimplifyOptions::Permissive;

    let emit_group = |groups: &mut Vec<GroupRecord>,
                      raw_clusters: &mut Vec<RawCluster>,
                      slice: &[WorkingCluster],
                      depth: u8,
                      raw_sphere: [f32; 4],
                      raw_error: f32,
                      is_terminal: bool,
                      material_id: u16,
                      bone_idx: u16|
     -> usize {
        let group_id = groups.len();
        let start = raw_clusters.len();
        for c in slice {
            let (cull_sphere, packed_cone) = compute_mesh_cluster_bounds(
                &c.indices,
                &local_pos_adapter,
                &welded_quant,
                aabb_min,
                extent_scale,
            );
            raw_clusters.push(RawCluster {
                group_id,
                refined: c.refined,
                dag_level: depth,
                indices: c.indices.clone(),
                cull_sphere,
                packed_cone,
                self_group_sphere: [0.0; 4],
                parent_group_sphere: [0.0; 4],
                self_error: 0.0,
                parent_error: 0.0,
                material_id,
                bone_idx,
                is_foliage_tri: false,
                voxel_brick: None,
            });
        }
        let end = raw_clusters.len();
        groups.push(GroupRecord {
            raw_sphere,
            raw_error,
            is_terminal,
            cluster_range: start..end,
        });
        group_id
    };

    let mut bucket_v_stamp = vec![0u32; welded_v_count];
    let mut bucket_p_stamp = vec![0u32; welded_v_count];
    let mut stamp_id = 0u32;
    let mut bucket_verts: Vec<u32> = Vec::new();
    let mut bucket_pos_ids: Vec<u32> = Vec::new();

    // 3a. Solid manifold wood / rock sub-DAGs (locked-border triangle simplification)
    for ((bone_idx, material_id), bucket_indices) in solid_buckets {
        if bucket_indices.is_empty() {
            continue;
        }
        stamp_id += 1;
        bucket_verts.clear();
        bucket_pos_ids.clear();
        for &vi in &bucket_indices {
            let v_idx = vi as usize;
            if bucket_v_stamp[v_idx] != stamp_id {
                bucket_v_stamp[v_idx] = stamp_id;
                bucket_verts.push(vi);
            }
            let r = pos_remap[v_idx] as usize;
            if bucket_p_stamp[r] != stamp_id {
                bucket_p_stamp[r] = stamp_id;
                bucket_pos_ids.push(r as u32);
                permanent_locked_pos[r] = false;
            }
        }

        let mut active_clusters = clusterize_indices(&bucket_indices, &local_pos_adapter, -1);
        if active_clusters.is_empty() {
            continue;
        }
        for c in &mut active_clusters {
            let (sphere, _) = compute_mesh_cluster_bounds(
                &c.indices,
                &local_pos_adapter,
                &welded_quant,
                aabb_min,
                extent_scale,
            );
            c.bounds_sphere = sphere;
            c.bounds_error = 0.0;
        }

        let mut depth: u32 = 0;
        while active_clusters.len() > 1 {
            let group_offsets = partition_clusters_into_groups(
                &mut active_clusters,
                &pos_remap,
                &local_pos_adapter,
                bake_cfg.partition_size.max(2),
            )?;
            let group_count = group_offsets.len() - 1;

            for &r in &bucket_pos_ids {
                let ru = r as usize;
                seen_group[ru] = u32::MAX;
                is_locked_pos[ru] = permanent_locked_pos[ru];
            }
            for g_idx in 0..group_count {
                let gid_u32 = g_idx as u32;
                for c in &active_clusters[group_offsets[g_idx]..group_offsets[g_idx + 1]] {
                    for &vi in &c.indices {
                        let r = pos_remap[vi as usize] as usize;
                        if seen_group[r] == u32::MAX {
                            seen_group[r] = gid_u32;
                        } else if seen_group[r] != gid_u32 {
                            is_locked_pos[r] = true;
                        }
                    }
                }
            }
            for &vi in &bucket_verts {
                let v = vi as usize;
                let r = pos_remap[v] as usize;
                if is_locked_pos[r] {
                    locks_boundary_only[v] = SimplifyVertex::Lock;
                    locks_with_protect[v] = SimplifyVertex::Lock;
                    if has_mixed_creased_uv_seam {
                        locks_smooth_uv_protect[v] = SimplifyVertex::Lock;
                    }
                } else {
                    locks_boundary_only[v] = SimplifyVertex::None;
                    locks_with_protect[v] = if uv_seam_pos[r] {
                        SimplifyVertex::Protect
                    } else {
                        SimplifyVertex::None
                    };
                    if has_mixed_creased_uv_seam {
                        locks_smooth_uv_protect[v] = if uv_smooth_seam_pos[r] {
                            SimplifyVertex::Protect
                        } else {
                            SimplifyVertex::None
                        };
                    }
                }
            }

            let mut pending: Vec<WorkingCluster> = Vec::new();
            let depth_u8 = depth.min(255) as u8;

            for g_idx in 0..group_count {
                let slice = &active_clusters[group_offsets[g_idx]..group_offsets[g_idx + 1]];
                merged.clear();
                let mut group_spheres = Vec::with_capacity(slice.len());
                let mut prev_error = 0.0f32;
                for c in slice {
                    merged.extend_from_slice(&c.indices);
                    group_spheres.push(c.bounds_sphere);
                    prev_error = prev_error.max(c.bounds_error);
                }
                let merged_sphere = compute_enclosing_sphere(&group_spheres);
                let target_indices = (((merged.len() / 3) as f32) * bake_cfg.simplify_ratio) as usize * 3;
                let max_allowed = ((merged.len() as f32) * bake_cfg.simplify_threshold) as usize;

                let mut try_simplify = |locks: &[SimplifyVertex]| -> Option<(Vec<u32>, f32)> {
                    let mut err = 0.0f32;
                    let simp = meshopt::simplify_with_attributes_and_locks(
                        &merged,
                        &local_pos_adapter,
                        &attrs,
                        &attr_weights,
                        5 * mem::size_of::<f32>(),
                        locks,
                        target_indices,
                        f32::MAX,
                        simplify_opts,
                        Some(&mut err),
                    );
                    if simp.is_empty()
                        || simp.len() >= merged.len()
                        || simp.len() > max_allowed
                        || !err.is_finite()
                    {
                        return None;
                    }
                    if !preserves_group_boundary(
                        &merged,
                        &simp,
                        &pos_remap,
                        &is_locked_pos,
                        &mut edge_scratch,
                    ) {
                        return None;
                    }
                    Some((simp, err))
                };

                let simplified_opt = try_simplify(&locks_with_protect)
                    .or_else(|| {
                        if has_mixed_creased_uv_seam {
                            try_simplify(&locks_smooth_uv_protect)
                        } else {
                            None
                        }
                    })
                    .or_else(|| {
                        if has_any_uv_seam {
                            try_simplify(&locks_boundary_only)
                        } else {
                            None
                        }
                    });

                if let Some((simplified, simp_err)) = simplified_opt {
                    let group_error = prev_error.max(simp_err);
                    let refined_id = emit_group(
                        &mut groups,
                        &mut raw_clusters,
                        slice,
                        depth_u8,
                        merged_sphere,
                        group_error,
                        false,
                        material_id,
                        bone_idx,
                    );
                    let mut next_clusters =
                        clusterize_indices(&simplified, &local_pos_adapter, refined_id as i32);
                    for nc in &mut next_clusters {
                        nc.bounds_sphere = merged_sphere;
                        nc.bounds_error = group_error;
                    }
                    pending.extend(next_clusters);
                } else {
                    emit_group(
                        &mut groups,
                        &mut raw_clusters,
                        slice,
                        depth_u8,
                        merged_sphere,
                        ROOT_PARENT_ERROR,
                        true,
                        material_id,
                        bone_idx,
                    );
                    for &vi in &merged {
                        permanent_locked_pos[pos_remap[vi as usize] as usize] = true;
                    }
                }
            }

            active_clusters = pending;
            depth += 1;
        }

        if let Some(root_cluster) = active_clusters.first() {
            let depth_u8 = depth.min(255) as u8;
            emit_group(
                &mut groups,
                &mut raw_clusters,
                std::slice::from_ref(root_cluster),
                depth_u8,
                root_cluster.bounds_sphere,
                ROOT_PARENT_ERROR,
                true,
                material_id,
                bone_idx,
            );
        }
    }

    // 3b. Porous foliage sub-DAGs (3D leaf/needle triangles -> 4x4x4 SGGX VoxelBrick hierarchy)
    for (bone_idx, tri_list) in foliage_buckets {
        build_foliage_voxel_subdag(
            &tri_list,
            &clean_indices,
            &clean_mats,
            &clean_colors,
            &local_pos_adapter,
            &welded_quant,
            &attrs,
            aabb_min,
            extent_scale,
            bone_idx,
            bake_cfg,
            &mut groups,
            &mut raw_clusters,
        )?;
    }

    if raw_clusters.is_empty() {
        return Err("DAG builder produced zero clusters".to_string());
    }

    // 4. Enforce strict bottom-up monotonicity of group error bounds AND enclosing group spheres.
    // Every cluster in group `g` satisfies `c.refined < g`, so ascending pass finalizes every child group first.
    let mut final_groups: Vec<FinalGroup> = Vec::with_capacity(groups.len());
    let mut root_cluster_count = 0usize;
    let err_eps = 1e-7 * extent_scale;

    for (g_idx, g) in groups.iter().enumerate() {
        let mut sphere = if g.raw_sphere.iter().all(|v| v.is_finite()) && g.raw_sphere[3] > 0.0 {
            g.raw_sphere
        } else if !g.cluster_range.is_empty() {
            raw_clusters[g.cluster_range.start].cull_sphere
        } else {
            [aabb_min[0], aabb_min[1], aabb_min[2], extent_scale]
        };
        let mut err = if g.is_terminal {
            ROOT_PARENT_ERROR
        } else {
            g.raw_error.max(err_eps)
        };

        for c_idx in g.cluster_range.clone() {
            let c = &raw_clusters[c_idx];
            sphere = expand_sphere_to_contain(sphere, c.cull_sphere);
            if c.refined >= 0 {
                let child_idx = c.refined as usize;
                assert!(
                    child_idx < g_idx,
                    "DAG builder emitted child group {child_idx} after parent group {g_idx}"
                );
                let child_g = &final_groups[child_idx];
                sphere = expand_sphere_to_contain(sphere, child_g.sphere);
                if !g.is_terminal {
                    let min_strict = child_g.error * (1.0 + 1e-5) + err_eps;
                    if err < min_strict {
                        err = min_strict;
                    }
                }
            }
        }

        if !g.is_terminal && (!err.is_finite() || err >= 1.0e29) {
            return Err(format!(
                "non-terminal group {g_idx} error {err} overflowed finite cut threshold (< 1e29)"
            ));
        }
        if g.is_terminal {
            root_cluster_count += g.cluster_range.len();
        }
        final_groups.push(FinalGroup { sphere, error: err });
    }

    // Assign identical shared selfGroup and parentGroup bounds & errors to every cluster.
    let mut max_dag_level = 0usize;
    for c in &mut raw_clusters {
        max_dag_level = max_dag_level.max(c.dag_level as usize);
        let pg = &final_groups[c.group_id];
        c.parent_group_sphere = pg.sphere;
        c.parent_error = pg.error;
        if c.refined < 0 {
            c.self_group_sphere = c.cull_sphere;
            c.self_error = 0.0;
        } else {
            let sg = &final_groups[c.refined as usize];
            c.self_group_sphere = sg.sphere;
            c.self_error = sg.error;
        }
        debug_assert!(
            c.parent_error > c.self_error,
            "monotonicity violation: parent_error={} <= self_error={}",
            c.parent_error,
            c.self_error
        );
    }

    // 5. Build top-down BVH4 (reordering clusters into contiguous leaf slices).
    let (bvh_nodes, cluster_order, max_bvh_depth) = build_unified_bvh4(&raw_clusters);
    if max_bvh_depth > 16 {
        return Err(format!("max_bvh_depth {max_bvh_depth} exceeds limit 16"));
    }

    // 6. Pack ClusterDesc[], PackedVertex[], 4-byte-aligned u8 IndexPool, and optional VoxelBrick[] in BVH leaf order.
    let mut clusters_out: Vec<ClusterDesc> = Vec::with_capacity(cluster_order.len());
    let mut vertices_out: Vec<PackedVertex> = Vec::new();
    let mut index_bytes: Vec<u8> = Vec::new();
    let mut voxel_bricks_out: Vec<VoxelBrick> = Vec::new();
    let mut total_dag_triangles = 0usize;
    let mut voxel_cluster_count = 0usize;
    let mut foliage_tri_cluster_count = 0usize;
    let any_bones = raw_clusters.iter().any(|rc| rc.bone_idx != BONE_UNSKINNED);
    let any_voxels = raw_clusters.iter().any(|rc| rc.voxel_brick.is_some());

    for &raw_idx in &cluster_order {
        let rc = &raw_clusters[raw_idx];
        if let Some(ref vb) = rc.voxel_brick {
            let brick_idx = voxel_bricks_out.len() as u32;
            voxel_bricks_out.push(vb.brick);
            voxel_cluster_count += 1;

            let prim_flags = pack_prim_flags_and_bone(
                true,
                vb.sigma_vert,
                vb.density,
                vb.gloss,
                rc.bone_idx,
            );
            clusters_out.push(ClusterDesc {
                self_group_sphere: rc.self_group_sphere,
                parent_group_sphere: rc.parent_group_sphere,
                cull_sphere: rc.cull_sphere,
                self_error: rc.self_error,
                parent_error: rc.parent_error,
                vertex_offset: brick_idx,
                tri_byte_offset: 0,
                packed_cone: rc.packed_cone,
                counts_and_mat: pack_counts_and_mat(
                    vb.occupied_count,
                    vb.occupied_count,
                    rc.material_id,
                ),
                dag_level_and_group: pack_dag_level_and_group(rc.dag_level, rc.group_id as u32),
                prim_flags_and_bone: prim_flags,
            });
            continue;
        }

        let (local_verts, local_tris) = meshopt::extract_meshlet_indices(&rc.indices);
        let vert_count = local_verts.len();
        let tri_count = local_tris.len() / 3;
        if vert_count > MAX_CLUSTER_VERTICES {
            return Err(format!(
                "cluster vertex count {vert_count} exceeds MAX_CLUSTER_VERTICES ({MAX_CLUSTER_VERTICES})"
            ));
        }
        if tri_count > MAX_CLUSTER_TRIANGLES {
            return Err(format!(
                "cluster triangle count {tri_count} exceeds MAX_CLUSTER_TRIANGLES ({MAX_CLUSTER_TRIANGLES})"
            ));
        }

        let vertex_offset = vertices_out.len() as u32;
        let tri_byte_offset = index_bytes.len() as u32;
        debug_assert_eq!(tri_byte_offset % 4, 0);

        for &orig_vid in &local_verts {
            let vi = orig_vid as usize;
            let (pos0, pos1) = pack_pos_bits(welded_quant[vi], false);
            vertices_out.push(PackedVertex {
                pos0,
                pos1,
                normal_oct: welded_normal_oct[vi],
                uv_f16: welded_uv_f16[vi],
            });
        }

        index_bytes.extend_from_slice(&local_tris);
        let padded = align4(index_bytes.len());
        index_bytes.resize(padded, 0);

        total_dag_triangles += tri_count;
        if rc.is_foliage_tri {
            foliage_tri_cluster_count += 1;
        }

        let prim_flags_and_bone = if any_bones || any_voxels {
            pack_prim_flags_and_bone(false, 1.0, 1.0, 0.14, rc.bone_idx)
        } else {
            0
        };

        clusters_out.push(ClusterDesc {
            self_group_sphere: rc.self_group_sphere,
            parent_group_sphere: rc.parent_group_sphere,
            cull_sphere: rc.cull_sphere,
            self_error: rc.self_error,
            parent_error: rc.parent_error,
            vertex_offset,
            tri_byte_offset,
            packed_cone: rc.packed_cone,
            counts_and_mat: pack_counts_and_mat(vert_count as u8, tri_count as u8, rc.material_id),
            dag_level_and_group: pack_dag_level_and_group(rc.dag_level, rc.group_id as u32),
            prim_flags_and_bone,
        });
    }

    let mut flags = if source.has_uvs { FLAG_HAS_UVS } else { 0 };
    if !voxel_bricks_out.is_empty() {
        flags |= FLAG_HAS_VOXELS;
    }
    if any_bones {
        flags |= FLAG_HAS_BONES;
    }
    let header = CmeshHeader {
        magic: crate::format::CMESH_MAGIC,
        version: crate::format::CMESH_VERSION,
        flags,
        max_bvh_depth,
        bvh_node_count: bvh_nodes.len() as u32,
        cluster_count: clusters_out.len() as u32,
        vertex_count: vertices_out.len() as u32,
        index_byte_count: index_bytes.len() as u32,
        aabb_min,
        extent_scale,
        section_offsets: [0; 4],
    };

    let stats = BakeStats {
        input_triangles,
        valid_triangles,
        total_dag_triangles,
        dag_levels: max_dag_level + 1,
        group_count: groups.len(),
        cluster_count: clusters_out.len(),
        root_cluster_count,
        bvh_node_count: bvh_nodes.len(),
        max_bvh_depth,
        vertex_count: vertices_out.len(),
        index_byte_count: index_bytes.len(),
        voxel_cluster_count,
        voxel_brick_count: voxel_bricks_out.len(),
        foliage_tri_cluster_count,
    };

    let data = CmeshData {
        header,
        bvh_nodes,
        clusters: clusters_out,
        vertices: vertices_out,
        index_bytes,
        voxel_bricks: voxel_bricks_out,
    };

    Ok((data, stats))
}

pub type CollisionProxy = (Vec<[f32; 3]>, Vec<u32>, [f32; 3], f32);

/// Generates a simplified deterministic collision proxy (.coll) from the same source mesh.
pub fn build_collision_proxy(source: &SourceMesh, target_triangles: usize) -> Result<CollisionProxy, String> {
    if source.positions.is_empty() || source.indices.is_empty() {
        return Ok((Vec::new(), Vec::new(), [0.0; 3], 1e-6));
    }
    let target_indices = (target_triangles.max(4) * 3).min(source.indices.len());
    let pos_adapter = VertexDataAdapter::new(
        bytemuck::cast_slice(&source.positions),
        mem::size_of::<[f32; 3]>(),
        0,
    )
    .map_err(|e| format!("failed to build VertexDataAdapter for collision proxy: {e:?}"))?;

    let mut error = 0.0f32;
    let simplified = meshopt::simplify(
        &source.indices,
        &pos_adapter,
        target_indices,
        f32::MAX,
        meshopt::SimplifyOptions::None,
        Some(&mut error),
    );
    if simplified.is_empty() {
        return Ok((Vec::new(), Vec::new(), [0.0; 3], 1e-6));
    }
    let (vert_count, remap) = meshopt::generate_vertex_remap_multi(
        source.positions.len(),
        &[meshopt::VertexStream::new(source.positions.as_ptr())],
        Some(&simplified),
    );
    let remapped_indices = meshopt::remap_index_buffer(Some(&simplified), vert_count, &remap);
    let remapped_positions = meshopt::remap_vertex_buffer(&source.positions, vert_count, &remap);
    if remapped_positions.is_empty() || remapped_indices.is_empty() {
        return Ok((Vec::new(), Vec::new(), [0.0; 3], 1e-6));
    }

    let mut aabb_min = [f32::INFINITY; 3];
    let mut aabb_max = [f32::NEG_INFINITY; 3];
    for &p in &remapped_positions {
        for k in 0..3 {
            aabb_min[k] = aabb_min[k].min(p[k]);
            aabb_max[k] = aabb_max[k].max(p[k]);
        }
    }
    let extent_scale = (aabb_max[0] - aabb_min[0])
        .max(aabb_max[1] - aabb_min[1])
        .max(aabb_max[2] - aabb_min[2])
        .max(1e-6);

    Ok((remapped_positions, remapped_indices, aabb_min, extent_scale))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collision_proxy_empty_returns_zero_aabb() {
        let empty = SourceMesh {
            positions: Vec::new(),
            normals: Vec::new(),
            uvs: Vec::new(),
            indices: Vec::new(),
            has_uvs: false,
            tri_materials: Vec::new(),
            tri_is_foliage: Vec::new(),
            tri_bones: Vec::new(),
            tri_colors: Vec::new(),
        };
        let (pos, idx, aabb_min, ext) = build_collision_proxy(&empty, 32).expect("empty proxy");
        assert!(pos.is_empty());
        assert!(idx.is_empty());
        assert_eq!(aabb_min, [0.0; 3]);
        assert!(ext.is_finite() && ext > 0.0);
    }
}
