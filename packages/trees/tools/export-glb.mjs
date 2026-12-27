#!/usr/bin/env node
// Trees out of a baked pack as `.glb` files, for Blender, Godot, Unity, Unreal and anything else that reads glTF.
//
//   node tools/export-glb.mjs forest.ctrees                       what is in the pack
//   node tools/export-glb.mjs forest.ctrees --shape 0 --out oak.glb
//   node tools/export-glb.mjs forest.ctrees --all --out trees/    every shape, a file each
// Each level of detail is a file of its own: oak.glb the tree at its best, then oak_LOD1.glb, oak_LOD2.glb, ...
//   ... --together        one file with every level (MSFT_lod: Babylon.js, UnityGLTF)
//   ... --leaves mesh     every leaf as its own triangles, one level, for a film or Nanite
//   ... --triangles 60000,15000,4000   how many triangles each level may have
//   ... --day 295         its leaves on that day of the year (here late October)
//   ... --leaf "#4d6b33"  its leaves' colour, where not its species' own
//   ... --texture 1024    how wide its leaves' picture is
//
// The photographs are AVIF files, which Node cannot read: `ffmpeg` must be on the path.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ALL_SPECIES, FILM_LEVELS, GAME_LEVELS, exportTreeGlb, openCookedTrees, unpackCookedTrees } from "../src/index.ts";

const run = promisify(execFile);
const assets = join(dirname(fileURLToPath(import.meta.url)), "../assets");

async function ffmpeg(args, input) {
  const job = run("ffmpeg", ["-v", "error", ...args], { encoding: "buffer", maxBuffer: 1 << 28 });
  if (input) {
    // (Its own account of what went wrong is what is shown, not that it stopped reading.)
    job.child.stdin.on("error", () => {});
    job.child.stdin.end(input);
  }
  try {
    return (await job).stdout;
  } catch (e) {
    if (e.code === "ENOENT") throw new Error("ffmpeg was not found: it reads the bark and leaf photographs (AVIF). Install it, or export from a page with exportTreeGlb.");
    throw e;
  }
}

/** An AVIF's texels as the browser gives them: RGBA, its alpha (a picture of its own in the file) in place. */
export async function readAvif(path) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", path]).catch((e) => {
    throw e.code === "ENOENT" ? new Error("ffprobe was not found: it comes with ffmpeg, which reads the bark and leaf photographs (AVIF).") : e;
  });
  const streams = stdout.trim().split("\n");
  const [width, height] = streams[0].split(",").map(Number);
  const how = streams.length > 1 ? ["-filter_complex", "[0:v:0]format=gbrp[c];[0:v:1]format=gray[a];[c][a]alphamerge,format=rgba"] : ["-pix_fmt", "rgba"];
  const data = await ffmpeg(["-i", path, ...how, "-frames:v", "1", "-f", "rawvideo", "-"]);
  return { data: new Uint8Array(data), width, height };
}

const read = new Map();
const scan = (kind, id) => {
  const key = `${kind}/${id}`;
  if (!read.has(key)) read.set(key, Promise.all(["albedo", "normal"].map((map) => readAvif(join(assets, kind, `${id}.${map}.avif`)))).then(([albedo, normal]) => ({ albedo, normal })));
  return read.get(key);
};
export const pictures = { bark: (id) => scan("bark", id), leaves: (id) => scan("leaves", id) };

/** Opaque pictures as JPEG, which is a fifth of a PNG; the leaves, which have holes, as PNG. */
export async function encode(p, kind) {
  const cutout = kind === "cutout";
  const how = cutout ? ["-pix_fmt", "rgba", "-c:v", "png", "-pred", "mixed", "-compression_level", "9"] : ["-pix_fmt", "yuvj444p", "-c:v", "mjpeg", "-q:v", "2"];
  const bytes = await ffmpeg(["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${p.width}x${p.height}`, "-i", "-", ...how, "-f", "image2pipe", "-"], Buffer.from(p.data.buffer, p.data.byteOffset, p.data.byteLength));
  return { mimeType: cutout ? "image/png" : "image/jpeg", bytes: new Uint8Array(bytes) };
}

const words = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function main(argv) {
  const value = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const file = argv[0];
  if (!file || file.startsWith("-")) {
    console.log("Usage: node tools/export-glb.mjs pack.ctrees [--shape N | --all] [--out file.glb | folder/] [--name Oak] [--together] [--leaves mesh] [--triangles a,b,c] [--texture 2048] [--day 295] [--leaf '#4d6b33']");
    return;
  }
  const pack = unpackCookedTrees(await openCookedTrees(readFileSync(file)));
  if (!argv.includes("--shape") && !argv.includes("--all")) {
    pack.variants.forEach((v, i) => console.log(`${String(i).padStart(3)}  ${v.speciesName}, ${v.grown.size.height} m tall, crown ${(2 * v.grown.size.crownRadius).toFixed(1)} m wide${v.grown.cambium?.twigs?.count ? "" : "  (cannot be exported: no Cambium sprays)"}`));
    console.log("Choose one with --shape N, or all of them with --all.");
    return;
  }
  const shapes = argv.includes("--all") ? pack.variants.map((_, i) => i) : [Number(value("--shape"))];
  const out = value("--out") ?? "./";
  const counts = value("--triangles")?.split(",").map(Number);
  if (counts?.some((n) => !(n > 0))) throw new Error("--triangles: numbers over 0, with commas between them");
  let levels = value("--leaves") === "mesh" ? FILM_LEVELS : GAME_LEVELS;
  if (counts) levels = [...counts.map((triangles, i) => ({ ...levels[Math.min(i, levels.length - (levels === GAME_LEVELS ? 2 : 1))], triangles })), ...(levels === GAME_LEVELS ? levels.slice(-1) : [])];
  for (const s of shapes) {
    const v = pack.variants[s];
    if (!v) throw new Error(`No shape ${value("--shape")} in this pack: it has 0 to ${pack.variants.length - 1}`);
    const row = ALL_SPECIES.find((r) => r.name === v.speciesName);
    if (!row) throw new Error(`"${v.speciesName}" is not one of the library's species: export it from your own code with exportTreeGlb and its row`);
    const species = value("--leaf") ? { ...row, leafColor: value("--leaf") } : row;
    const label = value("--name") ?? v.speciesName;
    const tree = await exportTreeGlb(v.grown, species, {
      name: label.replace(/\s+/g, "_"),
      levels,
      pictures,
      encode,
      ...(value("--texture") ? { leafTexture: Number(value("--texture")) } : {}),
      ...(value("--day") ? { day: Number(value("--day")) } : {}),
    });
    const path = out.endsWith(".glb") && shapes.length === 1 ? resolve(out) : resolve(out, `${words(label)}${shapes.length > 1 ? `-${s}` : ""}.glb`);
    mkdirSync(dirname(path), { recursive: true });
    const save = (p, bytes) => {
      writeFileSync(p, bytes);
      console.log(`${p}  ${(bytes.length / 1e6).toFixed(1)} MB`);
    };
    if (argv.includes("--together")) save(path, tree.together());
    else tree.levels.forEach((_, i) => save(i ? path.replace(/\.glb$/, `_LOD${i}.glb`) : path, tree.file(i)));
    for (const l of tree.levels) console.log(`  ${l.name}: ${l.triangles.toLocaleString("en")} triangles, ${l.vertices.toLocaleString("en")} vertices`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
