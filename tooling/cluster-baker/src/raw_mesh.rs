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

fn read_finite_f32(bytes: &[u8], off: &mut usize, what: &str) -> Result<f32, String> {
    let v = read_f32(bytes, off)?;
    if !v.is_finite() {
        return Err(format!(
            "non-finite {what} f32 ({v}) at offset {}",
            *off - 4
        ));
    }
    Ok(v)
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

    let vert_bytes = vert_count
        .checked_mul(32)
        .ok_or_else(|| format!("vertex byte count overflow (verts={vert_count})"))?;
    let index_bytes = tri_count
        .checked_mul(12)
        .ok_or_else(|| format!("index byte count overflow (tris={tri_count})"))?;
    let mut required_bytes = 24usize
        .checked_add(vert_bytes)
        .and_then(|n| n.checked_add(index_bytes))
        .ok_or_else(|| "rmesh total byte size overflow".to_string())?;

    if (flags & RMESH_FLAG_HAS_TRI_META) != 0 {
        let u16_padded = tri_count
            .checked_mul(2)
            .and_then(|n| n.checked_add(3))
            .map(|n| n & !3)
            .ok_or_else(|| format!("tri_meta u16 byte count overflow (tris={tri_count})"))?;
        let u8_padded = tri_count
            .checked_add(3)
            .map(|n| n & !3)
            .ok_or_else(|| format!("tri_meta u8 byte count overflow (tris={tri_count})"))?;
        let color_bytes = tri_count
            .checked_mul(12)
            .ok_or_else(|| format!("tri_meta color byte count overflow (tris={tri_count})"))?;
        required_bytes = required_bytes
            .checked_add(u16_padded)
            .and_then(|n| n.checked_add(u8_padded))
            .and_then(|n| n.checked_add(u16_padded))
            .and_then(|n| n.checked_add(color_bytes))
            .ok_or_else(|| "rmesh tri_meta total byte size overflow".to_string())?;
    }

    if required_bytes > bytes.len() {
        return Err(format!(
            "truncated .rmesh: expected at least {required_bytes} bytes, got {}",
            bytes.len()
        ));
    }

    let mut positions = Vec::with_capacity(vert_count);
    for _ in 0..vert_count {
        positions.push([
            read_finite_f32(bytes, &mut off, "position")?,
            read_finite_f32(bytes, &mut off, "position")?,
            read_finite_f32(bytes, &mut off, "position")?,
        ]);
    }

    let mut normals = Vec::with_capacity(vert_count);
    for _ in 0..vert_count {
        normals.push([
            read_finite_f32(bytes, &mut off, "normal")?,
            read_finite_f32(bytes, &mut off, "normal")?,
            read_finite_f32(bytes, &mut off, "normal")?,
        ]);
    }

    let mut uvs = Vec::with_capacity(vert_count);
    for _ in 0..vert_count {
        uvs.push([
            read_finite_f32(bytes, &mut off, "uv")?,
            read_finite_f32(bytes, &mut off, "uv")?,
        ]);
    }

    let mut indices = Vec::with_capacity(tri_count * 3);
    for _ in 0..(tri_count * 3) {
        let idx = read_u32(bytes, &mut off)?;
        if idx as usize >= vert_count {
            return Err(format!(
                "triangle index {idx} out of bounds (vert_count={vert_count})"
            ));
        }
        indices.push(idx);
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
                read_finite_f32(bytes, &mut off, "tri_color")?,
                read_finite_f32(bytes, &mut off, "tri_color")?,
                read_finite_f32(bytes, &mut off, "tri_color")?,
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

#[cfg(test)]
mod tests {
    use super::*;

    fn build_valid_rmesh(flags: u32, pos: [[f32; 3]; 3], idx: [u32; 3]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&RMESH_MAGIC.to_le_bytes());
        out.extend_from_slice(&RMESH_VERSION.to_le_bytes());
        out.extend_from_slice(&3u32.to_le_bytes());
        out.extend_from_slice(&1u32.to_le_bytes());
        out.extend_from_slice(&flags.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        for p in &pos {
            for c in p {
                out.extend_from_slice(&c.to_le_bytes());
            }
        }
        for _ in 0..3 {
            for c in [0.0f32, 1.0, 0.0] {
                out.extend_from_slice(&c.to_le_bytes());
            }
        }
        for _ in 0..3 {
            out.extend_from_slice(&0.0f32.to_le_bytes());
            out.extend_from_slice(&0.0f32.to_le_bytes());
        }
        for i in &idx {
            out.extend_from_slice(&i.to_le_bytes());
        }
        if (flags & RMESH_FLAG_HAS_TRI_META) != 0 {
            out.extend_from_slice(&1u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes()); // pad4
            out.extend_from_slice(&[1u8, 0, 0, 0]);
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes()); // pad4
            for c in [0.5f32, 0.5, 0.5] {
                out.extend_from_slice(&c.to_le_bytes());
            }
        }
        out
    }

    #[test]
    fn rejects_truncated_overflowing_bad_index_and_non_finite_rmesh() {
        let valid = build_valid_rmesh(
            RMESH_FLAG_HAS_UVS | RMESH_FLAG_HAS_TRI_META,
            [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
            [0, 1, 2],
        );
        assert!(load_raw_mesh_bytes(&valid).is_ok());

        // Truncated payload
        let truncated = &valid[..valid.len() - 4];
        assert!(load_raw_mesh_bytes(truncated).is_err());

        // Overflowing header counts (must fail before Vec::with_capacity panics)
        let mut overflow = valid.clone();
        overflow[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(load_raw_mesh_bytes(&overflow).is_err());

        let mut huge_tris = valid.clone();
        huge_tris[12..16].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(load_raw_mesh_bytes(&huge_tris).is_err());

        // Out-of-bounds triangle index
        let bad_idx = build_valid_rmesh(
            RMESH_FLAG_HAS_UVS,
            [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
            [0, 1, 99],
        );
        assert!(load_raw_mesh_bytes(&bad_idx).is_err());

        // Non-finite position coordinate
        let nan_pos = build_valid_rmesh(
            RMESH_FLAG_HAS_UVS,
            [[f32::NAN, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
            [0, 1, 2],
        );
        assert!(load_raw_mesh_bytes(&nan_pos).is_err());
    }
}
