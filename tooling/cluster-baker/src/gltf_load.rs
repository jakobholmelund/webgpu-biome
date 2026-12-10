use std::path::Path;

use crate::procedural::{SourceMesh, compute_area_weighted_normals};

type Mat4 = [[f32; 4]; 4];

const MAT4_IDENTITY: Mat4 = [
    [1.0, 0.0, 0.0, 0.0],
    [0.0, 1.0, 0.0, 0.0],
    [0.0, 0.0, 1.0, 0.0],
    [0.0, 0.0, 0.0, 1.0],
];

/// Column-major 4x4 matrix multiplication (`a * b`), matching glTF convention.
fn mat4_mul(a: Mat4, b: Mat4) -> Mat4 {
    let mut out = [[0.0f32; 4]; 4];
    for c in 0..4 {
        for r in 0..4 {
            out[c][r] = a[0][r] * b[c][0]
                + a[1][r] * b[c][1]
                + a[2][r] * b[c][2]
                + a[3][r] * b[c][3];
        }
    }
    out
}

fn transform_point(m: Mat4, p: [f32; 3]) -> [f32; 3] {
    [
        m[0][0] * p[0] + m[1][0] * p[1] + m[2][0] * p[2] + m[3][0],
        m[0][1] * p[0] + m[1][1] * p[1] + m[2][1] * p[2] + m[3][1],
        m[0][2] * p[0] + m[1][2] * p[1] + m[2][2] * p[2] + m[3][2],
    ]
}

#[inline]
fn cross3(u: [f32; 3], v: [f32; 3]) -> [f32; 3] {
    [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ]
}

#[inline]
fn dot3(u: [f32; 3], v: [f32; 3]) -> f32 {
    u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
}

fn normalized_upper3x3(m: Mat4) -> ([[f32; 3]; 3], f32) {
    let c0 = [m[0][0], m[0][1], m[0][2]];
    let c1 = [m[1][0], m[1][1], m[1][2]];
    let c2 = [m[2][0], m[2][1], m[2][2]];
    let l0 = dot3(c0, c0).sqrt();
    let l1 = dot3(c1, c1).sqrt();
    let l2 = dot3(c2, c2).sqrt();
    let max_col = l0.max(l1).max(l2);
    if !max_col.is_finite() || max_col <= 1e-30 {
        return ([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], 0.0);
    }
    let inv = 1.0 / max_col;
    (
        [
            [c0[0] * inv, c0[1] * inv, c0[2] * inv],
            [c1[0] * inv, c1[1] * inv, c1[2] * inv],
            [c2[0] * inv, c2[1] * inv, c2[2] * inv],
        ],
        max_col,
    )
}

fn det3(m: Mat4) -> f32 {
    let ([c0, c1, c2], max_col) = normalized_upper3x3(m);
    if max_col == 0.0 {
        return 0.0;
    }
    dot3(c0, cross3(c1, c2))
}

/// Column-major inverse-transpose `(M^-1)^T` of upper-left 3x3 for transforming normals
/// under arbitrary rotation, non-uniform scale, shear, reflection, and extreme uniform scales.
fn normal_matrix(m: Mat4) -> [[f32; 3]; 3] {
    let ([c0, c1, c2], max_col) = normalized_upper3x3(m);
    if max_col == 0.0 {
        return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    }

    let x12 = cross3(c1, c2);
    let det = dot3(c0, x12);
    if !det.is_finite() || det.abs() < 1e-12 {
        return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    }
    let inv_det = 1.0 / det;
    let x20 = cross3(c2, c0);
    let x01 = cross3(c0, c1);
    // Column j of N = (M^-1)^T satisfies dot(N_col_j, M_col_k) = delta_{jk}.
    [
        [x12[0] * inv_det, x12[1] * inv_det, x12[2] * inv_det],
        [x20[0] * inv_det, x20[1] * inv_det, x20[2] * inv_det],
        [x01[0] * inv_det, x01[1] * inv_det, x01[2] * inv_det],
    ]
}

fn transform_normal(nm: [[f32; 3]; 3], n: [f32; 3]) -> [f32; 3] {
    let x = nm[0][0] * n[0] + nm[1][0] * n[1] + nm[2][0] * n[2];
    let y = nm[0][1] * n[0] + nm[1][1] * n[1] + nm[2][1] * n[2];
    let z = nm[0][2] * n[0] + nm[1][2] * n[1] + nm[2][2] * n[2];
    let len = (x * x + y * y + z * z).sqrt();
    if len > 1e-8 {
        [x / len, y / len, z / len]
    } else {
        [0.0, 1.0, 0.0]
    }
}

fn triangulate_indices(mode: gltf::mesh::Mode, raw: &[u32], v_count: u32, flip_winding: bool) -> Vec<u32> {
    let mut tris = Vec::new();
    let push_tri = |tris: &mut Vec<u32>, a: u32, b: u32, c: u32| {
        if a >= v_count || b >= v_count || c >= v_count {
            return;
        }
        if flip_winding {
            tris.extend_from_slice(&[a, c, b]);
        } else {
            tris.extend_from_slice(&[a, b, c]);
        }
    };
    match mode {
        gltf::mesh::Mode::Triangles => {
            tris.reserve(raw.len());
            for tri in raw.chunks_exact(3) {
                push_tri(&mut tris, tri[0], tri[1], tri[2]);
            }
        }
        gltf::mesh::Mode::TriangleStrip => {
            if raw.len() >= 3 {
                tris.reserve((raw.len() - 2) * 3);
                for i in 0..(raw.len() - 2) {
                    if i % 2 == 0 {
                        push_tri(&mut tris, raw[i], raw[i + 1], raw[i + 2]);
                    } else {
                        push_tri(&mut tris, raw[i + 1], raw[i], raw[i + 2]);
                    }
                }
            }
        }
        gltf::mesh::Mode::TriangleFan if raw.len() >= 3 => {
            tris.reserve((raw.len() - 2) * 3);
            for i in 1..(raw.len() - 1) {
                push_tri(&mut tris, raw[0], raw[i], raw[i + 1]);
            }
        }
        _ => {}
    }
    tris
}

fn append_mesh(
    mesh: gltf::Mesh<'_>,
    world: Mat4,
    buffers: &[gltf::buffer::Data],
    out: &mut SourceMesh,
    any_uvs: &mut bool,
) {
    let nm = normal_matrix(world);
    let flip_winding = det3(world) < 0.0;

    for prim in mesh.primitives() {
        let mode = prim.mode();
        if !matches!(
            mode,
            gltf::mesh::Mode::Triangles
                | gltf::mesh::Mode::TriangleStrip
                | gltf::mesh::Mode::TriangleFan
        ) {
            continue;
        }
        let reader = prim.reader(|buffer| Some(&buffers[buffer.index()]));
        let Some(pos_iter) = reader.read_positions() else {
            continue;
        };
        let prim_positions: Vec<[f32; 3]> =
            pos_iter.map(|p| transform_point(world, p)).collect();
        let v_count = prim_positions.len();
        if v_count == 0 {
            continue;
        }

        let raw_indices: Vec<u32> = if let Some(idx_iter) = reader.read_indices() {
            idx_iter.into_u32().collect()
        } else {
            (0..v_count as u32).collect()
        };
        let prim_indices = triangulate_indices(mode, &raw_indices, v_count as u32, flip_winding);
        if prim_indices.is_empty() {
            continue;
        }

        let prim_normals: Vec<[f32; 3]> = if let Some(norm_iter) = reader.read_normals() {
            let mut ns: Vec<[f32; 3]> = norm_iter.map(|n| transform_normal(nm, n)).collect();
            ns.resize(v_count, [0.0, 1.0, 0.0]);
            ns
        } else {
            // Compute fallback normals only for this primitive (preserves authored normals on other primitives).
            compute_area_weighted_normals(&prim_positions, &prim_indices)
        };

        let prim_uvs: Vec<[f32; 2]> = if let Some(uv_iter) = reader.read_tex_coords(0) {
            *any_uvs = true;
            let mut uvs: Vec<[f32; 2]> = uv_iter.into_f32().collect();
            uvs.resize(v_count, [0.0, 0.0]);
            uvs
        } else {
            vec![[0.0, 0.0]; v_count]
        };

        let base_v = out.positions.len() as u32;
        out.positions.extend_from_slice(&prim_positions);
        out.normals.extend_from_slice(&prim_normals);
        out.uvs.extend_from_slice(&prim_uvs);
        out.indices.extend(prim_indices.into_iter().map(|i| base_v + i));
    }
}

fn visit_node(
    node: gltf::Node<'_>,
    parent_mat: Mat4,
    buffers: &[gltf::buffer::Data],
    out: &mut SourceMesh,
    any_uvs: &mut bool,
) {
    let local = node.transform().matrix();
    let world = mat4_mul(parent_mat, local);

    if let Some(mesh) = node.mesh() {
        append_mesh(mesh, world, buffers, out, any_uvs);
    }

    for child in node.children() {
        visit_node(child, world, buffers, out, any_uvs);
    }
}

pub fn load_gltf_mesh(path: &Path) -> Result<SourceMesh, String> {
    let (doc, buffers, _images) =
        gltf::import(path).map_err(|e| format!("failed to import {}: {e}", path.display()))?;

    let mut out = SourceMesh {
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
    let mut any_uvs = false;

    if let Some(scene) = doc.default_scene().or_else(|| doc.scenes().next()) {
        for node in scene.nodes() {
            visit_node(node, MAT4_IDENTITY, &buffers, &mut out, &mut any_uvs);
        }
    } else {
        for mesh in doc.meshes() {
            append_mesh(mesh, MAT4_IDENTITY, &buffers, &mut out, &mut any_uvs);
        }
    }

    if out.indices.is_empty() {
        return Err(format!("no triangle geometry found in {}", path.display()));
    }

    out.has_uvs = any_uvs;
    Ok(out)
}
