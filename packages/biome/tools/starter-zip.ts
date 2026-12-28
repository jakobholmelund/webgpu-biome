// The grove starter (examples/grove) as one file to download: the site's build lays it at /grove-starter.zip. The same
// folder gives the same bytes, whenever and wherever it is packed.

import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

const FROM = resolve(import.meta.dirname, "../../../examples/grove");
/** What a reader makes in it by running it, and a system's own clutter. */
const LEFT_OUT = /(^|\/)(node_modules|dist|public|pnpm-lock\.yaml|\.DS_Store)(\/|$)/;

/** The files of the starter, by their places in it. */
export const starterFiles = (from = FROM): string[] =>
  readdirSync(from, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => resolve(e.parentPath, e.name).slice(from.length + 1).replaceAll("\\", "/")).filter((p) => !LEFT_OUT.test(p)).sort();

export function starterZip(from = FROM): Buffer {
  const body: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const path of starterFiles(from)) {
    const file = readFileSync(resolve(from, path)), small = deflateRawSync(file, { level: 9 }), squeezed = small.length < file.length, held = squeezed ? small : file, name = Buffer.from(`grove-starter/${path}`);
    // What stands both before a file and in the list at the end: version 2.0, names in UTF-8, how it is packed, 1 January 2026, its sum and its sizes.
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0); about.writeUInt16LE(0x800, 2); about.writeUInt16LE(squeezed ? 8 : 0, 4); about.writeUInt16LE(0, 6); about.writeUInt16LE((46 << 9) | (1 << 5) | 1, 8);
    about.writeUInt32LE(crc32(file), 10); about.writeUInt32LE(held.length, 14); about.writeUInt32LE(file.length, 18); about.writeUInt16LE(name.length, 22);
    const row = Buffer.alloc(46);
    row.writeUInt32LE(0x02014b50, 0); row.writeUInt16LE((3 << 8) | 20, 4); about.copy(row, 6); row.writeUInt32LE((0o100644 << 16) >>> 0, 38); row.writeUInt32LE(at, 42);
    body.push(Buffer.from([0x50, 0x4b, 3, 4]), about, name, held);
    list.push(row, name);
    at += 30 + name.length + held.length;
  }
  const rows = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length / 2, 8); end.writeUInt16LE(list.length / 2, 10); end.writeUInt32LE(rows.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...body, rows, end]);
}
