#!/usr/bin/env node
// Download 8 real CC0 Poly Haven photogrammetry nature scans (1k glTF + PBR maps),
// bake each into a 16-byte-aligned BVH4 `.cmesh` Nanite asset via `tooling/cluster-baker`,
// keep baked `.cmesh` + `1k` `diff`/`nor_gl`/`arm` JPEGs + `manifest.json` under
// `packages/biome/lab/assets/photogrammetry/`, and clean up the temporary glTF source cache.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCmesh } from "../../clusters/src/format.ts";

const TOOL_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TOOL_DIR, "../../..");
const SRC_DIR = resolve(ROOT, "packages/biome/lab/assets/photogrammetry-src");
const OUT_DIR = resolve(ROOT, "packages/biome/lab/assets/photogrammetry");
const BAKER_BIN = resolve(ROOT, "tooling/cluster-baker/target/release/cluster-baker");

const ASSETS = [
  "coastal_cliff_01",
  "coastal_cliff_02",
  "rock_face_01",
  "rock_face_02",
  "coast_land_rocks_02",
  "boulder_01",
  "dead_tree_trunk",
  "tree_stump_01",
];

async function downloadFile(url, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  if (existsSync(dest)) return;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(dest, buf);
}

function computeTightAabbFromHeader(parsed) {
  const [minX, minY, minZ] = parsed.header.aabbMin;
  const ext = parsed.header.extentScale;
  const [sx, sy, sz, sr] = parsed.rootSphere;
  // Also scan vertex buffer positions for exact min/max bounds so seating & scaling are millimeter-accurate.
  const vCount = parsed.header.vertexCount;
  const dv = new DataView(parsed.vertexBytes.buffer, parsed.vertexBytes.byteOffset, parsed.vertexBytes.byteLength);
  let bx0 = Infinity, by0 = Infinity, bz0 = Infinity;
  let bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;
  const step = ext / 2097151;
  for (let i = 0; i < vCount; i++) {
    const o = i * 16;
    const w0 = dv.getUint32(o, true);
    const w1 = dv.getUint32(o + 4, true);
    const qx = w0 & 0x1fffff;
    const qy = ((w0 >>> 21) | (w1 << 11)) & 0x1fffff;
    const qz = (w1 >>> 10) & 0x1fffff;
    const px = minX + qx * step;
    const py = minY + qy * step;
    const pz = minZ + qz * step;
    if (px < bx0) bx0 = px;
    if (py < by0) by0 = py;
    if (pz < bz0) bz0 = pz;
    if (px > bx1) bx1 = px;
    if (py > by1) by1 = py;
    if (pz > bz1) bz1 = pz;
  }
  return {
    min: [Number(bx0.toFixed(4)), Number(by0.toFixed(4)), Number(bz0.toFixed(4))],
    max: [Number(bx1.toFixed(4)), Number(by1.toFixed(4)), Number(bz1.toFixed(4))],
    size: [Number((bx1 - bx0).toFixed(4)), Number((by1 - by0).toFixed(4)), Number((bz1 - bz0).toFixed(4))],
    rootSphere: [Number(sx.toFixed(4)), Number(sy.toFixed(4)), Number(sz.toFixed(4)), Number(sr.toFixed(4))],
  };
}

async function main() {
  mkdirSync(SRC_DIR, { recursive: true });
  mkdirSync(OUT_DIR, { recursive: true });

  if (!existsSync(BAKER_BIN)) {
    console.log("[bake-photogrammetry-poc] Building tooling/cluster-baker (release)...");
    execFileSync("cargo", ["build", "--manifest-path", resolve(ROOT, "tooling/cluster-baker/Cargo.toml"), "--release"], {
      stdio: "inherit",
    });
  }

  const manifest = [];
  for (let i = 0; i < ASSETS.length; i++) {
    const id = ASSETS[i];
    console.log(`\n[${i + 1}/${ASSETS.length}] Fetching ${id} (1k glTF) from Poly Haven...`);
    const metaRes = await fetch(`https://api.polyhaven.com/files/${id}`);
    if (!metaRes.ok) throw new Error(`HTTP ${metaRes.status} for metadata of ${id}`);
    const meta = await metaRes.json();
    const gEntry = meta.gltf?.["1k"]?.gltf;
    if (!gEntry) throw new Error(`Missing 1k glTF entry for ${id}`);

    const assetSrcDir = resolve(SRC_DIR, id);
    const gltfPath = resolve(assetSrcDir, `${id}_1k.gltf`);
    await downloadFile(gEntry.url, gltfPath);

    let diffFile = null;
    let norFile = null;
    let armFile = null;
    for (const [relPath, inc] of Object.entries(gEntry.include ?? {})) {
      const dest = resolve(assetSrcDir, relPath);
      await downloadFile(inc.url, dest);
      if (/_diff_1k\./i.test(relPath)) {
        diffFile = `${id}_diff.jpg`;
        writeFileSync(resolve(OUT_DIR, diffFile), readFileSync(dest));
      } else if (/_nor_gl_1k\./i.test(relPath)) {
        norFile = `${id}_nor_gl.jpg`;
        writeFileSync(resolve(OUT_DIR, norFile), readFileSync(dest));
      } else if (/_arm_1k\./i.test(relPath)) {
        armFile = `${id}_arm.jpg`;
        writeFileSync(resolve(OUT_DIR, armFile), readFileSync(dest));
      }
    }

    const outCmesh = resolve(OUT_DIR, `${id}.cmesh`);
    console.log(`  Baking ${id} -> ${outCmesh}`);
    execFileSync(
      BAKER_BIN,
      ["bake", "--input", gltfPath, "--output", outCmesh],
      { stdio: "inherit" },
    );

    const raw = readFileSync(outCmesh);
    const parsed = parseCmesh(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    const bounds = computeTightAabbFromHeader(parsed);
    const entry = {
      id,
      layer: i,
      cmesh: `${id}.cmesh`,
      cmeshBytes: raw.byteLength,
      diff: diffFile,
      nor: norFile,
      arm: armFile,
      sourceTriangles: parsed.sourceTriangleCount,
      totalDagTriangles: parsed.totalDagTriangles,
      dagLevels: parsed.dagLevelCount,
      clusterCount: parsed.header.clusterCount,
      vertexCount: parsed.header.vertexCount,
      hasUvs: (parsed.header.flags & 1) !== 0,
      bounds,
    };
    console.log(
      `  OK ${id}: ${(raw.byteLength / 1024).toFixed(0)} KB, ${entry.sourceTriangles} tris, ${entry.dagLevels} LOD levels, size=${bounds.size.join("x")} m`,
    );
    manifest.push(entry);
  }

  writeFileSync(resolve(OUT_DIR, "manifest.json"), JSON.stringify({ assets: manifest }, null, 2));
  console.log(`\n[bake-photogrammetry-poc] Cleaning up temporary source cache ${SRC_DIR}...`);
  rmSync(SRC_DIR, { recursive: true, force: true });
  const totalBytes = manifest.reduce((s, a) => s + a.cmeshBytes, 0);
  console.log(`[bake-photogrammetry-poc] Done! ${manifest.length} .cmesh files (${(totalBytes / (1024 * 1024)).toFixed(2)} MB total) -> ${OUT_DIR}/manifest.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
