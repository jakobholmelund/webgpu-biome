use std::path::PathBuf;
use std::time::Instant;

use clap::{Parser, Subcommand};

use cluster_baker::dag::{BakeConfig, bake_cmesh, build_collision_proxy};
use cluster_baker::format::{CmeshData, write_coll_bytes};
use cluster_baker::gltf_load::load_gltf_mesh;
use cluster_baker::raw_mesh::load_raw_mesh;
use cluster_baker::procedural::{
    generate_procedural_broadleaf_bough, generate_procedural_cliff,
    generate_procedural_pine_shoot, generate_procedural_tree_trunk,
    generate_procedural_unit_basalt, generate_procedural_unit_erratic,
    generate_procedural_unit_karst, generate_procedural_unit_rock,
};
use cluster_baker::{verify_foliage_voxel_cuts, verify_random_cuts};

#[derive(Parser)]
#[command(
    name = "cluster-baker",
    about = "Offline meshlet DAG & BVH4 baker emitting 16-byte-aligned .cmesh v1 files for webgpu-clusters"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Bake a .glb or .gltf asset into .cmesh v1 (and optional .coll proxy)
    Bake {
        /// Input .glb or .gltf path
        #[arg(short, long)]
        input: PathBuf,
        /// Output .cmesh path
        #[arg(short, long)]
        output: PathBuf,
        /// Optional simplified collision mesh (.coll) output path
        #[arg(long)]
        coll: Option<PathBuf>,
        /// Target triangle count for optional .coll collision proxy
        #[arg(long, default_value_t = 2048)]
        coll_tris: usize,
        /// Run topological crack verification across N random perspective + ortho cuts
        #[arg(long, default_value_t = 0)]
        verify_cuts: usize,
        /// Treat mesh as closed watertight manifold during --verify-cuts
        #[arg(long, default_value_t = true)]
        closed: bool,
        /// Enable separable foliage voxelization (solid wood stays triangles; foliage becomes 4x4x4 SGGX voxel bricks)
        #[arg(long, default_value_t = false)]
        voxelize_foliage: bool,
        /// Skip Level-0 foliage triangles and start foliage DAG leaves directly at fine 4x4x4 voxel bricks
        #[arg(long, default_value_t = false)]
        voxel_only_foliage: bool,
        /// Target child clusters/bricks merged into each 4x4x4 voxel brick
        #[arg(long, default_value_t = 6)]
        voxel_group_size: usize,
        /// Optional leaf group size for fine voxel bricks (0 = auto)
        #[arg(long, default_value_t = 0)]
        voxel_leaf_group_size: usize,
        /// Scale converting voxel step into geometric handoff error
        #[arg(long, default_value_t = 0.55)]
        voxel_error_scale: f32,
        /// Target sparse-octree voxel grid resolution along longest crown axis (0 = default 24)
        #[arg(long, default_value_t = 0)]
        voxel_grid_res: usize,
        /// Read Cambium crown sky-AO from uv.x and outward crown-lobe normals from vertex normals
        #[arg(long, default_value_t = false)]
        foliage_uv_crown_ao: bool,
    },
    /// Generate a deterministic high-poly procedural cliff, rock, or foliage assembly and bake it to .cmesh v1
    Procedural {
        /// Output .cmesh path
        #[arg(short, long)]
        output: PathBuf,
        /// Subdivision or foliage detail level (cliff: 206 => 509k tris; pine-shoot/broadleaf: 24..64)
        #[arg(long, default_value_t = 206)]
        subdiv: u32,
        /// Procedural shape preset (`cliff`, `unit-rock`, `unit-erratic`, `unit-karst`, `unit-basalt`, `pine-shoot`, `broadleaf-bough`, `weeping-bough`, `tree-trunk`)
        #[arg(long, default_value = "cliff")]
        shape: String,
        /// Deterministic RNG seed
        #[arg(long, default_value_t = 42)]
        seed: u64,
        /// Optional simplified collision mesh (.coll) output path
        #[arg(long)]
        coll: Option<PathBuf>,
        /// Target triangle count for optional .coll collision proxy
        #[arg(long, default_value_t = 2048)]
        coll_tris: usize,
        /// Run topological crack / foliage volume verification across N random perspective + ortho cuts
        #[arg(long, default_value_t = 100)]
        verify_cuts: usize,
        /// Enable separable foliage voxelization (auto-enabled for foliage shapes when passed)
        #[arg(long, default_value_t = false)]
        voxelize_foliage: bool,
        /// Target child clusters/bricks merged into each 4x4x4 voxel brick
        #[arg(long, default_value_t = 6)]
        voxel_group_size: usize,
        /// Scale converting voxel step into geometric handoff error
        #[arg(long, default_value_t = 0.55)]
        voxel_error_scale: f32,
    },
}

fn main() {
    let cli = Cli::parse();
    let t0 = Instant::now();

    let (source, output, coll, coll_tris, verify_cuts, closed, bake_cfg) = match cli.command {
        Command::Bake {
            input,
            output,
            coll,
            coll_tris,
            verify_cuts,
            closed,
            voxelize_foliage,
            voxel_only_foliage,
            voxel_group_size,
            voxel_leaf_group_size,
            voxel_error_scale,
            voxel_grid_res,
            foliage_uv_crown_ao,
        } => {
            let is_rmesh = input
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("rmesh"));
            let mesh = if is_rmesh {
                load_raw_mesh(&input)
            } else {
                load_gltf_mesh(&input)
            }
            .unwrap_or_else(|e| {
                eprintln!("error: {e}");
                std::process::exit(1);
            });
            let cfg = BakeConfig {
                voxelize_foliage: voxelize_foliage || voxel_only_foliage,
                voxel_only_foliage,
                voxel_group_size,
                voxel_leaf_group_size,
                voxel_error_scale,
                voxel_grid_res,
                foliage_uv_crown_ao,
                ..Default::default()
            };
            (mesh, output, coll, coll_tris, verify_cuts, closed, cfg)
        }
        Command::Procedural {
            output,
            subdiv,
            shape,
            seed,
            coll,
            coll_tris,
            verify_cuts,
            voxelize_foliage,
            voxel_group_size,
            voxel_error_scale,
        } => {
            let (mesh, auto_vox) = match shape.as_str() {
                "cliff" => (generate_procedural_cliff(subdiv, seed), false),
                "unit-rock" => (generate_procedural_unit_rock(subdiv, seed), false),
                "unit-erratic" => (generate_procedural_unit_erratic(subdiv, seed), false),
                "unit-karst" => (generate_procedural_unit_karst(subdiv, seed), false),
                "unit-basalt" => (generate_procedural_unit_basalt(subdiv, seed), false),
                "pine-shoot" => (generate_procedural_pine_shoot(subdiv, seed), true),
                "broadleaf-bough" => (generate_procedural_broadleaf_bough(subdiv, seed, false), true),
                "weeping-bough" => (generate_procedural_broadleaf_bough(subdiv, seed, true), true),
                "tree-trunk" => (generate_procedural_tree_trunk(subdiv, seed), false),
                other => {
                    eprintln!(
                        "error: unknown --shape \"{other}\" (expected \"cliff\", \"unit-rock\", \"unit-erratic\", \"unit-karst\", \"unit-basalt\", \"pine-shoot\", \"broadleaf-bough\", \"weeping-bough\", or \"tree-trunk\")"
                    );
                    std::process::exit(1);
                }
            };
            let cfg = BakeConfig {
                voxelize_foliage: voxelize_foliage || auto_vox,
                voxel_group_size,
                voxel_error_scale,
                ..Default::default()
            };
            (mesh, output, coll, coll_tris, verify_cuts, true, cfg)
        }
    };

    let t_load = t0.elapsed();
    let (cmesh, stats) = bake_cmesh(&source, &bake_cfg).unwrap_or_else(|e| {
        eprintln!("error: {e}");
        std::process::exit(1);
    });
    let t_bake = t0.elapsed() - t_load;

    let bytes = cmesh.to_bytes();
    if let Some(parent) = output.parent()
        && !parent.as_os_str().is_empty()
    {
        std::fs::create_dir_all(parent).unwrap_or_else(|e| {
            eprintln!("error creating directory {}: {e}", parent.display());
            std::process::exit(1);
        });
    }
    std::fs::write(&output, &bytes).unwrap_or_else(|e| {
        eprintln!("error writing {}: {e}", output.display());
        std::process::exit(1);
    });

    println!(
        "baked {} ({:.2} MB) in {:.2}s (load {:.2}s + bake {:.2}s)",
        output.display(),
        bytes.len() as f64 / (1024.0 * 1024.0),
        t0.elapsed().as_secs_f64(),
        t_load.as_secs_f64(),
        t_bake.as_secs_f64()
    );
    println!(
        "  input tris: {} (valid: {}), DAG tris: {}, levels: {}, groups: {}, clusters: {} (roots: {})",
        stats.input_triangles,
        stats.valid_triangles,
        stats.total_dag_triangles,
        stats.dag_levels,
        stats.group_count,
        stats.cluster_count,
        stats.root_cluster_count
    );
    println!(
        "  BVH4 nodes: {} (max depth: {}), vertices: {}, index bytes: {}, voxel bricks: {} (foliage tri clusters: {})",
        stats.bvh_node_count,
        stats.max_bvh_depth,
        stats.vertex_count,
        stats.index_byte_count,
        stats.voxel_brick_count,
        stats.foliage_tri_cluster_count
    );

    if let Some(coll_path) = coll {
        let (cpos, cidx, aabb_min, extent) =
            build_collision_proxy(&source, coll_tris).unwrap_or_else(|e| {
                eprintln!("error building collision proxy: {e}");
                std::process::exit(1);
            });
        let coll_bytes = write_coll_bytes(&cpos, &cidx, aabb_min, extent);
        std::fs::write(&coll_path, &coll_bytes).unwrap_or_else(|e| {
            eprintln!("error writing {}: {e}", coll_path.display());
            std::process::exit(1);
        });
        println!(
            "  coll proxy: {} ({} tris, {:.1} KB)",
            coll_path.display(),
            cidx.len() / 3,
            coll_bytes.len() as f64 / 1024.0
        );
    }

    if verify_cuts > 0 {
        let parsed = CmeshData::from_bytes(&bytes).unwrap_or_else(|e| {
            eprintln!("error re-parsing .cmesh: {e}");
            std::process::exit(1);
        });
        let persp = (verify_cuts * 3).div_ceil(4);
        let ortho = verify_cuts - persp;
        if !parsed.voxel_bricks.is_empty() {
            let summary = verify_foliage_voxel_cuts(&parsed, &source, persp, ortho, 0xF011_A6E1)
                .unwrap_or_else(|e| {
                    eprintln!("FOLIAGE VOXEL VERIFICATION FAILED: {e}");
                    std::process::exit(1);
                });
            println!(
                "  verified {} foliage/voxel cuts: 0 missing volume, 0 wood cracks, {} DAG levels (tri-cuts {}, voxel-cuts {}, mixed {})",
                summary.total_cuts,
                summary.distinct_dag_levels_seen,
                summary.cuts_with_foliage_tris,
                summary.cuts_with_voxels,
                summary.cuts_with_mixed_tri_and_voxel
            );
        } else {
            let summary = verify_random_cuts(&parsed, persp, ortho, closed, 0xC11F_F00D)
                .unwrap_or_else(|e| {
                    eprintln!("CRACK VERIFICATION FAILED: {e}");
                    std::process::exit(1);
                });
            println!(
                "  verified {} random cuts ({} persp + {} ortho): 0 cracks, {} DAG levels exercised, active clusters {}..{}",
                summary.total_cuts,
                summary.perspective_cuts,
                summary.orthographic_cuts,
                summary.distinct_dag_levels_seen,
                summary.min_active_clusters,
                summary.max_active_clusters
            );
        }
    }
}
