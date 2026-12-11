// Compact binary raw mesh reader (`.rmesh` v1) for feeding Cambium/species wood + foliage
// geometry directly from Node/TypeScript tooling into `cluster-baker` with exact per-triangle
// material IDs, foliage flags, skeletal bone indices, and linear albedo colors.

use std::path::Path;

use crate::procedural::SourceMesh;

pub const RMESH_MAGIC: u32 = 0x4853_4D52; // "RMSH" little-endian
pub const RMESH_VERSION: u32 = 1;
pub const RMESH_FLAG_HAS_UVS: u32 = 1 << 0;
pub const RMESH_FLAG_HAS_TRI_META: u32 = 1 << 1;

fn read_u32(bytes: &[u8], off: &mut usize) -> Result<u32, String> {
    if *off + 4 > bytes.len() {
        return Err(format!("unexpected EOF reading u32 at offset {}", *off));
    }
    let v = u32::from_le_bytes(bytes[*off..*off + 4].try_into().unwrap());
    *off += 4;
    Ok(v)
}

fn read_f32(bytes: &[u8], off: &mut usize) -> Result<f32, String> {
    Ok(f32::from_bits(read_u32(bytes, off)?))
}

fn read_u16(bytes: &[u8], off: &mut usize) -> Result<u16, String> {
    if *off + 2 > bytes.len() {
        return Err(format!("unexpected EOF reading u16 at offset {}", *off));
    }
    let v = u16::from_le_bytes(bytes[*off..*off + 2].try_into().unwrap());
    *off += 2;
    Ok(v)
}

fn align4(off: &mut usize) {
    *off = (*off + 3) & !3;
}

pub fn load_raw_mesh_bytes(bytes: &[u8]) -> Result<SourceMesh, String> {
    let mut off = 0usize;
    let magic = read_u32(bytes, &mut off)?;
    if magic != RMESH_MAGIC {
        return Err(format!("invalid .rmesh magic: 0x{magic:08X}"));
    }
    let version = read_u32(bytes, &mut off)?;
    if version != RMESH_VERSION {
        return Err(format!("unsupported .rmesh version: {version}"));
    }
    let vert_count = read_u32(bytes, &mut off)? as usize;
    let tri_count = read_u32(bytes, &mut off)? as usize;
    let flags = read_u32(bytes, &mut off)?;
    let _reserved = read_u32(bytes, &mut off)?;

    if vert_count == 0 || tri_count == 0 {
        return Err(format!(
            "empty .rmesh (verts={vert_count}, tris={tri_count})"
        ));
    }

    let mut positions = Vec::with_capacity(vert_count);
    for _ in 0..vert_count {
        positions.push([
            read_f32(bytes, &mut off)?,
            read_f32(bytes, &mut off)?,
            read_f32(bytes, &mut off)?,
        ]);
    }

    let mut normals = Vec::with_capacity(vert_count);
    for _ in 0..vert_count {
        normals.push([
            read_f32(bytes, &mut off)?,
            read_f32(bytes, &mut off)?,
            read_f32(bytes, &mut off)?,
        ]);
    }

    let mut uvs = Vec::with_capacity(vert_count);
    for _ in 0..vert_count {
        uvs.push([read_f32(bytes, &mut off)?, read_f32(bytes, &mut off)?]);
    }

    let mut indices = Vec::with_capacity(tri_count * 3);
    for _ in 0..(tri_count * 3) {
        indices.push(read_u32(bytes, &mut off)?);
    }

    let mut tri_materials = Vec::new();
    let mut tri_is_foliage = Vec::new();
    let mut tri_bones = Vec::new();
    let mut tri_colors = Vec::new();

    if (flags & RMESH_FLAG_HAS_TRI_META) != 0 {
        tri_materials.reserve(tri_count);
        for _ in 0..tri_count {
            tri_materials.push(read_u16(bytes, &mut off)?);
        }
        align4(&mut off);

        if off + tri_count > bytes.len() {
            return Err(format!("unexpected EOF reading tri_is_foliage at offset {off}"));
        }
        tri_is_foliage.reserve(tri_count);
        for &b in &bytes[off..off + tri_count] {
            tri_is_foliage.push(b != 0);
        }
        off += tri_count;
        align4(&mut off);

        tri_bones.reserve(tri_count);
        for _ in 0..tri_count {
            tri_bones.push(read_u16(bytes, &mut off)?);
        }
        align4(&mut off);

        tri_colors.reserve(tri_count);
        for _ in 0..tri_count {
            tri_colors.push([
                read_f32(bytes, &mut off)?,
                read_f32(bytes, &mut off)?,
                read_f32(bytes, &mut off)?,
            ]);
        }
    }

    Ok(SourceMesh {
        positions,
        normals,
        uvs,
        indices,
        has_uvs: (flags & RMESH_FLAG_HAS_UVS) != 0,
        tri_materials,
        tri_is_foliage,
        tri_bones,
        tri_colors,
    })
}

pub fn load_raw_mesh(path: &Path) -> Result<SourceMesh, String> {
    let bytes = std::fs::read(path)
        .map_err(|e| format!("failed to read {}: {e}", path.display()))?;
    load_raw_mesh_bytes(&bytes)
}
