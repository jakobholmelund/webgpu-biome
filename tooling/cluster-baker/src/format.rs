use bytemuck::{Pod, Zeroable};
use half::f16;

pub const CMESH_MAGIC: u32 = 0x4853_4D43; // "CMSH" little-endian
pub const CMESH_VERSION: u32 = 1;
pub const COLL_MAGIC: u32 = 0x4C4C_4F43; // "COLL" little-endian
pub const COLL_VERSION: u32 = 1;

pub const MAX_CLUSTER_VERTICES: usize = 64;
pub const MAX_CLUSTER_TRIANGLES: usize = 124;

pub const QUANT_BITS: u32 = 21;
pub const QUANT_MAX: u32 = (1 << QUANT_BITS) - 1; // 2_097_151
pub const QUANT_MAX_F32: f32 = QUANT_MAX as f32;

pub const ROOT_PARENT_ERROR: f32 = 1.0e30;
pub const BVH_EMPTY_CHILD: u32 = 0xFFFF_FFFF;
pub const BVH_LEAF_BIT: u32 = 0x8000_0000;

pub const FLAG_HAS_UVS: u32 = 1 << 0;
pub const FLAG_HAS_AO: u32 = 1 << 1;
pub const FLAG_HAS_TANGENT_SIGN: u32 = 1 << 2;
pub const FLAG_HAS_VOXELS: u32 = 1 << 3;
pub const FLAG_HAS_BONES: u32 = 1 << 4;

pub const CLUSTER_FLAG_VOXEL: u32 = 1 << 0;
pub const BONE_UNSKINNED: u16 = 0xFFFF;

pub const VOXEL_MAGIC: u32 = 0x4B52_4256; // "VBRK" little-endian
pub const VOXEL_SECTION_HEADER_BYTES: usize = 16;
pub const VOXEL_BRICK_BYTES: usize = 64;

pub const SGGX_SIGMA_MIN: f32 = 0.40;
pub const SGGX_SIGMA_MAX: f32 = 1.70;
pub const SGGX_GLOSS_MIN: f32 = 0.04;
pub const SGGX_GLOSS_MAX: f32 = 0.35;
pub const SGGX_FLASH_MAX: f32 = 0.45;

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct CmeshHeader {
    pub magic: u32,                // 0x00
    pub version: u32,              // 0x04
    pub flags: u32,                // 0x08
    pub max_bvh_depth: u32,        // 0x0C
    pub bvh_node_count: u32,       // 0x10
    pub cluster_count: u32,        // 0x14
    pub vertex_count: u32,         // 0x18
    pub index_byte_count: u32,     // 0x1C
    pub aabb_min: [f32; 3],        // 0x20
    pub extent_scale: f32,         // 0x2C
    pub section_offsets: [u32; 4], // 0x30: [bvhOffset, clusterOffset, vertexOffset, indexOffset]
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct Bvh4Node {
    /// Conservative enclosing sphere (cx, cy, cz, radius) for each of up to 4 children.
    /// Strictly encloses cullSphere, selfGroupSphere, and parentGroupSphere of all descendant clusters.
    pub spheres: [[f32; 4]; 4],     // 64 B
    /// Maximum parent_error among all clusters in child subtree i (ROOT_PARENT_ERROR if contains root).
    pub max_parent_error: [f32; 4], // 16 B
    /// Minimum self_error among all clusters in child subtree i (0.0 if contains leaf).
    pub min_self_error: [f32; 4],   // 16 B
    /// Child references:
    /// - 0xFFFF_FFFF: empty slot
    /// - bit 31 == 0: inner Bvh4Node index
    /// - bit 31 == 1: leaf cluster slice: bits 0..24 = first_cluster, bits 24..31 = cluster_count (1..=127)
    pub child_refs: [u32; 4],       // 16 B
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct ClusterDesc {
    /// v0: Shared self group bounding sphere (cx, cy, cz, radius).
    pub self_group_sphere: [f32; 4],
    /// v1: Shared parent group bounding sphere (cx, cy, cz, radius).
    pub parent_group_sphere: [f32; 4],
    /// v2: Tight per-cluster culling bounding sphere (cx, cy, cz, radius).
    pub cull_sphere: [f32; 4],
    /// v3: selfError, parentError, vertexOffset, triByteOffset.
    pub self_error: f32,
    pub parent_error: f32,
    pub vertex_offset: u32,
    pub tri_byte_offset: u32,
    /// v4: packedCone, countsAndMat, dagLevelAndGroup, primFlagsAndBone.
    /// - packed_cone: i8x3 cone_axis_s8 (bytes 0..3) | i8 cone_cutoff_s8 (byte 3, 127 = degenerate)
    /// - counts_and_mat: vertCount(u8) | triCount(u8) << 8 | materialId(u16) << 16
    ///   (for voxel clusters: occupiedCount | occupiedCount << 8 | materialId << 16)
    /// - dag_level_and_group: dagLevel(u8) | groupId(u24) << 8
    /// - prim_flags_and_bone:
    ///   - bit 0: CLUSTER_FLAG_VOXEL (0 = triangles, 1 = 4x4x4 voxel brick)
    ///   - bits 1..8: quantized SGGX sigmaVert (0.40..1.70)
    ///   - bits 8..12: quantized sub-voxel optical density (0..1)
    ///   - bits 12..16: quantized cuticle gloss (0.04..0.35)
    ///   - bits 16..32: boneIdx (0xFFFF = unskinned/static, 0..65534 = SO(3) bone index)
    pub packed_cone: u32,
    pub counts_and_mat: u32,
    pub dag_level_and_group: u32,
    pub prim_flags_and_bone: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct VoxelSectionHeader {
    pub magic: u32,
    pub brick_count: u32,
    pub brick_stride: u32,
    pub reserved: u32,
}

/// 64-byte (16-byte-aligned) `4x4x4` SGGX Volumetric Voxel Brick.
/// Voxel index layout: `voxelIdx = x + 4*y + 16*z` in `0..63`.
/// Octant index layout: `oct = (x >> 1) | ((y >> 1) << 1) | ((z >> 1) << 2)` in `0..7`.
#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct VoxelBrick {
    /// 64-bit occupancy bitmask (`lo` = bits 0..31 for z=0..1, `hi` = bits 32..63 for z=2..3).
    pub occupancy_lo: u32,
    pub occupancy_hi: u32,
    /// Brick linear albedo RGB (8:8:8) | undersideFlash (u8: 0..255 -> 0..0.45).
    pub albedo_and_flash: u32,
    /// Brick seasonal tint RGB (8:8:8) | crown transmittance (u8: 0..255 -> 0..1.0).
    pub tint_and_transmittance: u32,
    /// Local cube origin & uniform voxel step `(originX, originY, originZ, voxelStep)`.
    pub origin_and_step: [f32; 4],
    /// 8 per-octant packed octahedral macro normals (`snorm8 x 2` per octant, 2 octants per `u32`).
    pub octant_normals: [u32; 4],
    /// 8 per-octant volumetric self-shadowing / AO (`u8` each, 0..255 -> 0..1).
    pub octant_ao: [u32; 2],
    /// 8 per-octant tonal variation (`low4` = brightness 0.65..1.35, `high4` = seasonal warmth 0..1).
    pub octant_luma_var: [u32; 2],
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct PackedVertex {
    /// Bits 0..21: qx (21-bit mesh-global quantized X), bits 21..32: qy[0..11]
    pub pos0: u32,
    /// Bits 0..10: qy[11..21], bits 10..31: qz (21-bit), bit 31: tangent sign (0 = +1, 1 = -1)
    pub pos1: u32,
    /// Octahedral normal packed as snorm16 x 2 (low 16 = ox, high 16 = oy)
    pub normal_oct: u32,
    /// Texture UV packed as IEEE-754 float16 x 2 (low 16 = u, high 16 = v)
    pub uv_f16: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct CollHeader {
    pub magic: u32,
    pub version: u32,
    pub vertex_count: u32,
    pub index_count: u32,
    pub aabb_min: [f32; 3],
    pub extent_scale: f32,
}

const _: () = assert!(std::mem::size_of::<CmeshHeader>() == 64);
const _: () = assert!(std::mem::size_of::<Bvh4Node>() == 112);
const _: () = assert!(std::mem::size_of::<ClusterDesc>() == 80);
const _: () = assert!(std::mem::size_of::<PackedVertex>() == 16);
const _: () = assert!(std::mem::size_of::<VoxelSectionHeader>() == 16);
const _: () = assert!(std::mem::size_of::<VoxelBrick>() == 64);
const _: () = assert!(std::mem::size_of::<CollHeader>() == 32);

#[inline]
pub fn align16(n: usize) -> usize {
    (n + 15) & !15
}

#[inline]
pub fn align4(n: usize) -> usize {
    (n + 3) & !3
}

#[inline]
pub fn quantize_pos(p: [f32; 3], aabb_min: [f32; 3], extent_scale: f32) -> [u32; 3] {
    let inv = 1.0 / extent_scale.max(1e-6);
    let q = |v: f32, min_v: f32| -> u32 {
        let t = ((v - min_v) * inv).clamp(0.0, 1.0);
        (t * QUANT_MAX_F32).round().clamp(0.0, QUANT_MAX_F32) as u32
    };
    [
        q(p[0], aabb_min[0]),
        q(p[1], aabb_min[1]),
        q(p[2], aabb_min[2]),
    ]
}

#[inline]
pub fn dequantize_pos(q: [u32; 3], aabb_min: [f32; 3], extent_scale: f32) -> [f32; 3] {
    let step = extent_scale / QUANT_MAX_F32;
    [
        aabb_min[0] + (q[0] as f32) * step,
        aabb_min[1] + (q[1] as f32) * step,
        aabb_min[2] + (q[2] as f32) * step,
    ]
}

#[inline]
pub fn pack_pos_bits(q: [u32; 3], tangent_sign_neg: bool) -> (u32, u32) {
    let qx = q[0] & QUANT_MAX;
    let qy = q[1] & QUANT_MAX;
    let qz = q[2] & QUANT_MAX;
    let pos0 = qx | ((qy & 0x7FF) << 21);
    let sign_bit = if tangent_sign_neg { 1u32 << 31 } else { 0u32 };
    let pos1 = ((qy >> 11) & 0x3FF) | (qz << 10) | sign_bit;
    (pos0, pos1)
}

#[inline]
pub fn unpack_pos_bits(pos0: u32, pos1: u32) -> ([u32; 3], bool) {
    let qx = pos0 & QUANT_MAX;
    let qy = (pos0 >> 21) | ((pos1 & 0x3FF) << 11);
    let qz = (pos1 >> 10) & QUANT_MAX;
    let sign_neg = (pos1 >> 31) != 0;
    ([qx, qy, qz], sign_neg)
}

#[inline]
pub fn encode_oct_normal(n: [f32; 3]) -> [f32; 2] {
    let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
    let (nx, ny, nz) = if len > 1e-8 {
        (n[0] / len, n[1] / len, n[2] / len)
    } else {
        (0.0, 1.0, 0.0)
    };
    let l1 = nx.abs() + ny.abs() + nz.abs();
    let mut ox = nx / l1;
    let mut oy = ny / l1;
    if nz < 0.0 {
        let sx = if ox >= 0.0 { 1.0 } else { -1.0 };
        let sy = if oy >= 0.0 { 1.0 } else { -1.0 };
        let new_x = (1.0 - oy.abs()) * sx;
        let new_y = (1.0 - ox.abs()) * sy;
        ox = new_x;
        oy = new_y;
    }
    [ox.clamp(-1.0, 1.0), oy.clamp(-1.0, 1.0)]
}

#[inline]
pub fn decode_oct_normal(oct: [f32; 2]) -> [f32; 3] {
    let mut x = oct[0];
    let mut y = oct[1];
    let z = 1.0 - x.abs() - y.abs();
    if z < 0.0 {
        let sx = if x >= 0.0 { 1.0 } else { -1.0 };
        let sy = if y >= 0.0 { 1.0 } else { -1.0 };
        let nx = (1.0 - y.abs()) * sx;
        let ny = (1.0 - x.abs()) * sy;
        x = nx;
        y = ny;
    }
    let len = (x * x + y * y + z * z).sqrt().max(1e-8);
    [x / len, y / len, z / len]
}

#[inline]
pub fn pack_oct_normal(n: [f32; 3]) -> u32 {
    let oct = encode_oct_normal(n);
    let sx = (oct[0].clamp(-1.0, 1.0) * 32767.0).round() as i16 as u16 as u32;
    let sy = (oct[1].clamp(-1.0, 1.0) * 32767.0).round() as i16 as u16 as u32;
    sx | (sy << 16)
}

#[inline]
pub fn unpack_oct_normal(packed: u32) -> [f32; 3] {
    let sx = (packed & 0xFFFF) as u16 as i16;
    let sy = ((packed >> 16) & 0xFFFF) as u16 as i16;
    let ox = (sx as f32 / 32767.0).clamp(-1.0, 1.0);
    let oy = (sy as f32 / 32767.0).clamp(-1.0, 1.0);
    decode_oct_normal([ox, oy])
}

#[inline]
pub fn pack_uv_f16(uv: [f32; 2]) -> u32 {
    let u = f16::from_f32(uv[0]).to_bits() as u32;
    let v = f16::from_f32(uv[1]).to_bits() as u32;
    u | (v << 16)
}

#[inline]
pub fn unpack_uv_f16(packed: u32) -> [f32; 2] {
    let u = f16::from_bits((packed & 0xFFFF) as u16).to_f32();
    let v = f16::from_bits(((packed >> 16) & 0xFFFF) as u16).to_f32();
    [u, v]
}

#[inline]
pub fn pack_cone(axis_s8: [i8; 3], cutoff_s8: i8) -> u32 {
    (axis_s8[0] as u8 as u32)
        | ((axis_s8[1] as u8 as u32) << 8)
        | ((axis_s8[2] as u8 as u32) << 16)
        | ((cutoff_s8 as u8 as u32) << 24)
}

#[inline]
pub fn pack_counts_and_mat(vert_count: u8, tri_count: u8, material_id: u16) -> u32 {
    (vert_count as u32) | ((tri_count as u32) << 8) | ((material_id as u32) << 16)
}

#[inline]
pub fn pack_dag_level_and_group(dag_level: u8, group_id: u32) -> u32 {
    (dag_level as u32) | ((group_id & 0x00FF_FFFF) << 8)
}

#[inline]
pub fn pack_prim_flags_and_bone(
    is_voxel: bool,
    sigma_vert: f32,
    density: f32,
    gloss: f32,
    bone_idx: u16,
) -> u32 {
    let b0 = if is_voxel { CLUSTER_FLAG_VOXEL } else { 0 };
    let q_sigma = (((sigma_vert - SGGX_SIGMA_MIN) / (SGGX_SIGMA_MAX - SGGX_SIGMA_MIN))
        .clamp(0.0, 1.0)
        * 127.0)
        .round() as u32
        & 0x7F;
    let q_dens = (density.clamp(0.0, 1.0) * 15.0).round() as u32 & 0x0F;
    let q_gloss = (((gloss - SGGX_GLOSS_MIN) / (SGGX_GLOSS_MAX - SGGX_GLOSS_MIN))
        .clamp(0.0, 1.0)
        * 15.0)
        .round() as u32
        & 0x0F;
    b0 | (q_sigma << 1) | (q_dens << 8) | (q_gloss << 12) | ((bone_idx as u32) << 16)
}

#[inline]
pub fn unpack_prim_flags_and_bone(v: u32) -> (bool, f32, f32, f32, u16) {
    let is_voxel = (v & CLUSTER_FLAG_VOXEL) != 0;
    let sigma_vert =
        SGGX_SIGMA_MIN + (((v >> 1) & 0x7F) as f32 / 127.0) * (SGGX_SIGMA_MAX - SGGX_SIGMA_MIN);
    let density = ((v >> 8) & 0x0F) as f32 / 15.0;
    let gloss =
        SGGX_GLOSS_MIN + (((v >> 12) & 0x0F) as f32 / 15.0) * (SGGX_GLOSS_MAX - SGGX_GLOSS_MIN);
    let bone_idx = ((v >> 16) & 0xFFFF) as u16;
    (is_voxel, sigma_vert, density, gloss, bone_idx)
}

#[inline]
pub fn pack_oct_normal_8(n: [f32; 3]) -> u16 {
    let oct = encode_oct_normal(n);
    let sx = (oct[0].clamp(-1.0, 1.0) * 127.0).round() as i8 as u8 as u16;
    let sy = (oct[1].clamp(-1.0, 1.0) * 127.0).round() as i8 as u8 as u16;
    sx | (sy << 8)
}

#[inline]
pub fn unpack_oct_normal_8(packed: u16) -> [f32; 3] {
    let sx = (packed & 0xFF) as u8 as i8;
    let sy = ((packed >> 8) & 0xFF) as u8 as i8;
    let ox = (sx as f32 / 127.0).clamp(-1.0, 1.0);
    let oy = (sy as f32 / 127.0).clamp(-1.0, 1.0);
    decode_oct_normal([ox, oy])
}

#[inline]
pub fn pack_rgba8(r: f32, g: f32, b: f32, a: f32) -> u32 {
    let c = |x: f32| (x.clamp(0.0, 1.0) * 255.0).round() as u32;
    c(r) | (c(g) << 8) | (c(b) << 16) | (c(a) << 24)
}

#[inline]
pub fn unpack_rgba8(packed: u32) -> [f32; 4] {
    [
        (packed & 0xFF) as f32 / 255.0,
        ((packed >> 8) & 0xFF) as f32 / 255.0,
        ((packed >> 16) & 0xFF) as f32 / 255.0,
        ((packed >> 24) & 0xFF) as f32 / 255.0,
    ]
}

#[inline]
pub fn encode_bvh_leaf(first_cluster: u32, cluster_count: u32) -> u32 {
    assert!(first_cluster <= 0x00FF_FFFF, "first_cluster exceeds 24-bit limit");
    assert!(
        (1..=127).contains(&cluster_count),
        "leaf cluster_count {cluster_count} must be in 1..=127"
    );
    BVH_LEAF_BIT | ((cluster_count & 0x7F) << 24) | (first_cluster & 0x00FF_FFFF)
}

#[inline]
pub fn decode_bvh_leaf(child_ref: u32) -> (u32, u32) {
    let first = child_ref & 0x00FF_FFFF;
    let count = (child_ref >> 24) & 0x7F;
    (first, count)
}

impl ClusterDesc {
    #[inline]
    pub fn vert_count(&self) -> usize {
        (self.counts_and_mat & 0xFF) as usize
    }

    #[inline]
    pub fn tri_count(&self) -> usize {
        ((self.counts_and_mat >> 8) & 0xFF) as usize
    }

    #[inline]
    pub fn material_id(&self) -> u16 {
        ((self.counts_and_mat >> 16) & 0xFFFF) as u16
    }

    #[inline]
    pub fn dag_level(&self) -> u8 {
        (self.dag_level_and_group & 0xFF) as u8
    }

    #[inline]
    pub fn group_id(&self) -> u32 {
        (self.dag_level_and_group >> 8) & 0x00FF_FFFF
    }

    #[inline]
    pub fn is_voxel(&self) -> bool {
        (self.prim_flags_and_bone & CLUSTER_FLAG_VOXEL) != 0
    }

    #[inline]
    pub fn sigma_vert(&self) -> f32 {
        unpack_prim_flags_and_bone(self.prim_flags_and_bone).1
    }

    #[inline]
    pub fn bone_idx(&self, header_flags: u32) -> u16 {
        if (header_flags & FLAG_HAS_BONES) == 0 {
            BONE_UNSKINNED
        } else {
            ((self.prim_flags_and_bone >> 16) & 0xFFFF) as u16
        }
    }
}

impl VoxelBrick {
    #[inline]
    pub fn occupancy(&self) -> u64 {
        (self.occupancy_lo as u64) | ((self.occupancy_hi as u64) << 32)
    }

    #[inline]
    pub fn is_occupied(&self, x: usize, y: usize, z: usize) -> bool {
        if x >= 4 || y >= 4 || z >= 4 {
            return false;
        }
        let bit = x + (y << 2) + (z << 4);
        ((self.occupancy() >> bit) & 1) != 0
    }

    #[inline]
    pub fn octant_normal(&self, oct: usize) -> [f32; 3] {
        let o = oct.min(7);
        let word = self.octant_normals[o >> 1];
        let p16 = if (o & 1) == 0 {
            (word & 0xFFFF) as u16
        } else {
            ((word >> 16) & 0xFFFF) as u16
        };
        unpack_oct_normal_8(p16)
    }
}

#[derive(Clone, Debug)]
pub struct CmeshData {
    pub header: CmeshHeader,
    pub bvh_nodes: Vec<Bvh4Node>,
    pub clusters: Vec<ClusterDesc>,
    pub vertices: Vec<PackedVertex>,
    pub index_bytes: Vec<u8>,
    pub voxel_bricks: Vec<VoxelBrick>,
}

impl CmeshData {
    pub fn to_bytes(&self) -> Vec<u8> {
        let header_size = std::mem::size_of::<CmeshHeader>();
        let bvh_bytes = bytemuck::cast_slice(&self.bvh_nodes);
        let cluster_bytes = bytemuck::cast_slice(&self.clusters);
        let vertex_bytes = bytemuck::cast_slice(&self.vertices);
        let index_len_aligned4 = align4(self.index_bytes.len());

        let bvh_offset = align16(header_size);
        let cluster_offset = align16(bvh_offset + bvh_bytes.len());
        let vertex_offset = align16(cluster_offset + cluster_bytes.len());
        let index_offset = align16(vertex_offset + vertex_bytes.len());
        let base_end = align16(index_offset + index_len_aligned4);

        let has_voxels = !self.voxel_bricks.is_empty();
        let voxel_bytes = bytemuck::cast_slice(&self.voxel_bricks);
        let total_size = if has_voxels {
            align16(base_end + VOXEL_SECTION_HEADER_BYTES + voxel_bytes.len())
        } else {
            base_end
        };

        let mut header = self.header;
        header.magic = CMESH_MAGIC;
        header.version = CMESH_VERSION;
        if has_voxels {
            header.flags |= FLAG_HAS_VOXELS;
        } else {
            header.flags &= !FLAG_HAS_VOXELS;
        }
        header.bvh_node_count = self.bvh_nodes.len() as u32;
        header.cluster_count = self.clusters.len() as u32;
        header.vertex_count = self.vertices.len() as u32;
        header.index_byte_count = index_len_aligned4 as u32;
        header.section_offsets = [
            bvh_offset as u32,
            cluster_offset as u32,
            vertex_offset as u32,
            index_offset as u32,
        ];

        let mut out = vec![0u8; total_size];
        out[0..header_size].copy_from_slice(bytemuck::bytes_of(&header));
        out[bvh_offset..bvh_offset + bvh_bytes.len()].copy_from_slice(bvh_bytes);
        out[cluster_offset..cluster_offset + cluster_bytes.len()].copy_from_slice(cluster_bytes);
        out[vertex_offset..vertex_offset + vertex_bytes.len()].copy_from_slice(vertex_bytes);
        out[index_offset..index_offset + self.index_bytes.len()].copy_from_slice(&self.index_bytes);

        if has_voxels {
            let vhdr = VoxelSectionHeader {
                magic: VOXEL_MAGIC,
                brick_count: self.voxel_bricks.len() as u32,
                brick_stride: VOXEL_BRICK_BYTES as u32,
                reserved: 0,
            };
            out[base_end..base_end + VOXEL_SECTION_HEADER_BYTES]
                .copy_from_slice(bytemuck::bytes_of(&vhdr));
            let vb_off = base_end + VOXEL_SECTION_HEADER_BYTES;
            out[vb_off..vb_off + voxel_bytes.len()].copy_from_slice(voxel_bytes);
        }
        out
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        let header_size = std::mem::size_of::<CmeshHeader>();
        if bytes.len() < header_size {
            return Err(format!("cmesh buffer too small: {} bytes", bytes.len()));
        }
        let header: CmeshHeader = bytemuck::pod_read_unaligned(&bytes[0..header_size]);
        if header.magic != CMESH_MAGIC {
            return Err(format!("invalid cmesh magic: 0x{:08X}", header.magic));
        }
        if header.version != CMESH_VERSION {
            return Err(format!("unsupported cmesh version: {}", header.version));
        }
        if header.max_bvh_depth == 0 || header.max_bvh_depth > 16 {
            return Err(format!(
                "cmesh max_bvh_depth {} out of range [1..=16]",
                header.max_bvh_depth
            ));
        }
        if header.bvh_node_count == 0 || header.cluster_count == 0 {
            return Err(format!(
                "cmesh has empty hierarchy (bvh={}, clusters={})",
                header.bvh_node_count, header.cluster_count
            ));
        }
        if !header.index_byte_count.is_multiple_of(4) {
            return Err(format!(
                "cmesh index_byte_count {} is not 4-byte aligned",
                header.index_byte_count
            ));
        }
        if !header.extent_scale.is_finite()
            || header.extent_scale <= 0.0
            || !header.aabb_min.iter().all(|v| v.is_finite())
        {
            return Err("cmesh header has invalid non-finite bounds".to_string());
        }
        for (i, &off) in header.section_offsets.iter().enumerate() {
            if off % 16 != 0 {
                return Err(format!("section {i} offset {off} is not 16-byte aligned"));
            }
            if (off as usize) < header_size {
                return Err(format!(
                    "section {i} offset {off} overlaps {header_size}-byte header"
                ));
            }
        }

        let bvh_off = header.section_offsets[0] as usize;
        let cluster_off = header.section_offsets[1] as usize;
        let vertex_off = header.section_offsets[2] as usize;
        let index_off = header.section_offsets[3] as usize;

        let bvh_len = (header.bvh_node_count as usize)
            .checked_mul(std::mem::size_of::<Bvh4Node>())
            .ok_or_else(|| "cmesh bvh section size overflow".to_string())?;
        let cluster_len = (header.cluster_count as usize)
            .checked_mul(std::mem::size_of::<ClusterDesc>())
            .ok_or_else(|| "cmesh cluster section size overflow".to_string())?;
        let vertex_len = (header.vertex_count as usize)
            .checked_mul(std::mem::size_of::<PackedVertex>())
            .ok_or_else(|| "cmesh vertex section size overflow".to_string())?;
        let index_len = header.index_byte_count as usize;

        let check_range = |off: usize, len: usize| -> Result<std::ops::Range<usize>, String> {
            let end = off
                .checked_add(len)
                .ok_or_else(|| "cmesh section offset overflow".to_string())?;
            if end > bytes.len() {
                return Err("cmesh section extends past end of file".to_string());
            }
            Ok(off..end)
        };

        let bvh_range = check_range(bvh_off, bvh_len)?;
        let cluster_range = check_range(cluster_off, cluster_len)?;
        let vertex_range = check_range(vertex_off, vertex_len)?;
        let index_range = check_range(index_off, index_len)?;

        fn read_pod_vec<T: Pod>(slice: &[u8]) -> Vec<T> {
            let elem = std::mem::size_of::<T>();
            slice
                .chunks_exact(elem)
                .map(bytemuck::pod_read_unaligned::<T>)
                .collect()
        }

        let bvh_nodes: Vec<Bvh4Node> = read_pod_vec(&bytes[bvh_range]);
        let clusters: Vec<ClusterDesc> = read_pod_vec(&bytes[cluster_range]);
        let vertices: Vec<PackedVertex> = read_pod_vec(&bytes[vertex_range]);
        let index_bytes = bytes[index_range].to_vec();

        // Optional 16-byte-aligned VoxelBrick pool when FLAG_HAS_VOXELS is set.
        let has_voxels = (header.flags & FLAG_HAS_VOXELS) != 0;
        let voxel_bricks: Vec<VoxelBrick> = if has_voxels {
            let v_sec_off = align16(index_off + index_len);
            let vhdr_range = check_range(v_sec_off, VOXEL_SECTION_HEADER_BYTES)?;
            let vhdr: VoxelSectionHeader = bytemuck::pod_read_unaligned(&bytes[vhdr_range]);
            if vhdr.magic != VOXEL_MAGIC {
                return Err(format!("invalid voxel section magic: 0x{:08X}", vhdr.magic));
            }
            if vhdr.brick_stride as usize != VOXEL_BRICK_BYTES {
                return Err(format!(
                    "unsupported voxel brick stride {} (expected {})",
                    vhdr.brick_stride, VOXEL_BRICK_BYTES
                ));
            }
            let v_len = (vhdr.brick_count as usize)
                .checked_mul(VOXEL_BRICK_BYTES)
                .ok_or_else(|| "voxel brick section size overflow".to_string())?;
            let v_range = check_range(v_sec_off + VOXEL_SECTION_HEADER_BYTES, v_len)?;
            read_pod_vec(&bytes[v_range])
        } else {
            Vec::new()
        };

        // Validate ClusterDesc bounds, monotonicity, and local index / voxel brick ranges.
        for (ci, c) in clusters.iter().enumerate() {
            if !c.self_error.is_finite()
                || c.self_error < 0.0
                || !c.parent_error.is_finite()
                || c.parent_error <= c.self_error
            {
                return Err(format!(
                    "cluster {ci} has invalid error bounds: self={}, parent={}",
                    c.self_error, c.parent_error
                ));
            }

            if c.is_voxel() {
                if !has_voxels {
                    return Err(format!(
                        "cluster {ci} sets CLUSTER_FLAG_VOXEL but header lacks FLAG_HAS_VOXELS"
                    ));
                }
                let brick_idx = c.vertex_offset as usize;
                if brick_idx >= voxel_bricks.len() {
                    return Err(format!(
                        "voxel cluster {ci} brick index {brick_idx} out of range (voxel_brick_count {})",
                        voxel_bricks.len()
                    ));
                }
                let brick = &voxel_bricks[brick_idx];
                if brick.occupancy_lo == 0 && brick.occupancy_hi == 0 {
                    return Err(format!("voxel cluster {ci} references empty brick {brick_idx}"));
                }
                if !brick.origin_and_step.iter().all(|v| v.is_finite())
                    || brick.origin_and_step[3] <= 0.0
                {
                    return Err(format!(
                        "voxel cluster {ci} brick {brick_idx} has invalid origin_and_step {:?}",
                        brick.origin_and_step
                    ));
                }
            } else {
                let vc = c.vert_count();
                let tc = c.tri_count();
                if vc == 0 || vc > MAX_CLUSTER_VERTICES {
                    return Err(format!(
                        "cluster {ci} vert_count {vc} out of range [1..={MAX_CLUSTER_VERTICES}]"
                    ));
                }
                if tc == 0 || tc > MAX_CLUSTER_TRIANGLES {
                    return Err(format!(
                        "cluster {ci} tri_count {tc} out of range [1..={MAX_CLUSTER_TRIANGLES}]"
                    ));
                }
                let v_end = (c.vertex_offset as usize)
                    .checked_add(vc)
                    .ok_or_else(|| format!("cluster {ci} vertex_offset overflow"))?;
                if v_end > vertices.len() {
                    return Err(format!(
                        "cluster {ci} vertex range {}..{v_end} exceeds vertex_count {}",
                        c.vertex_offset,
                        vertices.len()
                    ));
                }
                let t_off = c.tri_byte_offset as usize;
                let t_end = t_off
                    .checked_add(tc * 3)
                    .ok_or_else(|| format!("cluster {ci} tri_byte_offset overflow"))?;
                if t_end > index_bytes.len() {
                    return Err(format!(
                        "cluster {ci} index byte range {t_off}..{t_end} exceeds index_byte_count {}",
                        index_bytes.len()
                    ));
                }
                for &li in &index_bytes[t_off..t_end] {
                    if (li as usize) >= vc {
                        return Err(format!(
                            "cluster {ci} local index {li} out of range (vert_count {vc})"
                        ));
                    }
                }
            }
        }

        // Validate every BVH4 node slot bounds.
        let bvh_count = bvh_nodes.len();
        let cluster_count = clusters.len();
        for (ni, node) in bvh_nodes.iter().enumerate() {
            for &cref in &node.child_refs {
                if cref == BVH_EMPTY_CHILD {
                    continue;
                }
                if (cref & BVH_LEAF_BIT) != 0 {
                    let (first, count) = decode_bvh_leaf(cref);
                    let end = (first as usize)
                        .checked_add(count as usize)
                        .ok_or_else(|| format!("bvh node {ni} leaf slice overflow"))?;
                    if count == 0 || end > cluster_count {
                        return Err(format!(
                            "bvh node {ni} leaf slice {first}..{end} out of range (cluster_count {cluster_count})"
                        ));
                    }
                } else if (cref as usize) >= bvh_count {
                    return Err(format!(
                        "bvh node {ni} child node index {cref} out of range (bvh_node_count {bvh_count})"
                    ));
                }
            }
        }

        // Iterative 3-color DFS from root node 0 to reject cycles and depth > max_bvh_depth.
        // state: 0 = unvisited, 1 = on stack (visiting), 2 = done
        let mut state = vec![0u8; bvh_count];
        let mut height = vec![0u32; bvh_count];
        let mut stack: Vec<(usize, u8)> = vec![(0, 0)];
        state[0] = 1;
        while let Some((ni, slot)) = stack.last_mut() {
            let cur = *ni;
            let s = *slot as usize;
            if s >= 4 {
                let mut h = 1u32;
                for &cref in &bvh_nodes[cur].child_refs {
                    if cref != BVH_EMPTY_CHILD && (cref & BVH_LEAF_BIT) == 0 {
                        h = h.max(height[cref as usize] + 1);
                    }
                }
                height[cur] = h;
                state[cur] = 2;
                stack.pop();
                continue;
            }
            *slot += 1;
            let cref = bvh_nodes[cur].child_refs[s];
            if cref != BVH_EMPTY_CHILD && (cref & BVH_LEAF_BIT) == 0 {
                let child = cref as usize;
                match state[child] {
                    1 => return Err(format!("bvh4 hierarchy contains a cycle involving node {child}")),
                    0 => {
                        state[child] = 1;
                        stack.push((child, 0));
                    }
                    _ => {}
                }
            }
        }
        if height[0] > header.max_bvh_depth {
            return Err(format!(
                "bvh4 depth {} exceeds header max_bvh_depth {}",
                height[0], header.max_bvh_depth
            ));
        }

        Ok(Self {
            header,
            bvh_nodes,
            clusters,
            vertices,
            index_bytes,
            voxel_bricks,
        })
    }
}

pub fn write_coll_bytes(
    positions: &[[f32; 3]],
    indices: &[u32],
    aabb_min: [f32; 3],
    extent_scale: f32,
) -> Vec<u8> {
    let header_size = std::mem::size_of::<CollHeader>();
    let pos_bytes = bytemuck::cast_slice(positions);
    let idx_bytes = bytemuck::cast_slice(indices);
    let pos_off = align16(header_size);
    let idx_off = align16(pos_off + pos_bytes.len());
    let total = align16(idx_off + idx_bytes.len());

    let header = CollHeader {
        magic: COLL_MAGIC,
        version: COLL_VERSION,
        vertex_count: positions.len() as u32,
        index_count: indices.len() as u32,
        aabb_min,
        extent_scale,
    };

    let mut out = vec![0u8; total];
    out[0..header_size].copy_from_slice(bytemuck::bytes_of(&header));
    out[pos_off..pos_off + pos_bytes.len()].copy_from_slice(pos_bytes);
    out[idx_off..idx_off + idx_bytes.len()].copy_from_slice(idx_bytes);
    out
}
