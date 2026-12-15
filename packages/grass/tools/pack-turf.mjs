// node tools/pack-turf.mjs /path/to/unpacked/Golf-Turf
// ImageMagick 7 reads the linear PNG samples. No colour management or
// alpha premultiplication may be applied to these four independent channels.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

const root = process.argv[2];
if (!root) throw new Error("Expected the folder containing the seven Golf Turf map folders");
const names = ["green", "collar", "fairway", "first-cut", "thatch", "worn", "divot"];
const n = 512;
const packed = Buffer.alloc(names.length * n * n * 4);
for (const [row, name] of names.entries()) {
  const read = (map, format = "gray") => {
    const path = join(root, name, map + ".png");
    const bytes = execFileSync("magick", [path, "-filter", "Box", "-resize", n + "x" + n + "!", "-depth", "8", format + ":-"]);
    if (bytes.length !== n * n * (format === "rgb" ? 3 : 1)) throw new Error("Unexpected size for " + path);
    return bytes;
  };
  const normal = read("normal", "rgb");
  const rough = read("roughness");
  const ao = read("ao");
  for (let i = 0; i < n * n; i++) {
    const j = (row * n * n + i) * 4;
    packed[j] = normal[i * 3];
    packed[j + 1] = normal[i * 3 + 1];
    packed[j + 2] = rough[i];
    packed[j + 3] = ao[i];
  }
}
const path = new URL("../lab/golf-turf/surface.bin", import.meta.url);
// Six significant bits per channel. Round before compression so the
// result can be uploaded as RGBA8 directly, with no shader unpacking.
for (let i = 0; i < packed.length; i++) packed[i] = Math.round(Math.round(packed[i] * 63 / 255) * 255 / 63);
writeFileSync(path, deflateSync(packed, { level: 9 }));
