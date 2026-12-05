#!/usr/bin/env node
// Compares two folders of pictures (PNG, as tools/grounds.mjs --shots saves them) pixel by pixel: for each picture
// in both, how many pixels differ, by how much at most, and the share that differ by more than 8 (of 255) in any
// channel. With --out <dir>, a picture of each difference (black where none, brighter where more, x8).
//
//   node tools/pngdiff.mjs <dir a> <dir b> [--out <dir>]
//
// (Reads 8-bit RGB and RGBA PNGs, not interlaced: what a canvas's toDataURL makes. No packages needed.)

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
const outDir = outAt >= 0 ? args.splice(outAt, 2)[1] : null;
const [dirA, dirB] = args;
if (!dirA || !dirB) {
  console.error("usage: node tools/pngdiff.mjs <dir a> <dir b> [--out <dir>]");
  process.exit(2);
}

function decode(file) {
  const buf = readFileSync(file);
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data[8];
      const colour = data[9];
      if (depth !== 8 || data[12] !== 0 || (colour !== 2 && colour !== 6)) throw new Error(`${file}: not an 8-bit RGB(A) PNG without interlace`);
      channels = colour === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const line = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let v = src[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = v & 255;
    }
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 4; k++) px[(y * width + x) * 4 + k] = k < channels ? line[x * channels + k] : 255;
    }
    prev.set(line);
  }
  return { width, height, px };
}

function encode(width, height, px) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(px.buffer, px.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const names = readdirSync(dirA).filter((f) => f.endsWith(".png")).sort();
let anyDiffer = false;
if (outDir) mkdirSync(outDir, { recursive: true });
for (const name of names) {
  let b;
  try {
    b = decode(join(dirB, name));
  } catch {
    console.log(`${name}: not in ${dirB}`);
    anyDiffer = true;
    continue;
  }
  const a = decode(join(dirA, name));
  if (a.width !== b.width || a.height !== b.height) {
    console.log(`${name}: ${a.width}x${a.height} against ${b.width}x${b.height}`);
    anyDiffer = true;
    continue;
  }
  const n = a.width * a.height;
  let differ = 0;
  let over8 = 0;
  let most = 0;
  let sum = 0;
  const diff = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(a.px[i * 4 + k] - b.px[i * 4 + k]));
    if (d) differ++;
    if (d > 8) over8++;
    most = Math.max(most, d);
    sum += d;
    const v = Math.min(255, d * 8);
    diff.set([v, v, v, 255], i * 4);
  }
  if (differ) anyDiffer = true;
  console.log(`${name}: ${differ === 0 ? "identical" : `${differ} of ${n} pixels differ (${((100 * differ) / n).toFixed(2)}%), ${((100 * over8) / n).toFixed(2)}% by more than 8, most by ${most}, mean ${(sum / n).toFixed(3)}`}`);
  if (outDir) writeFileSync(join(outDir, name), encode(a.width, a.height, diff));
}
console.log(anyDiffer ? "pngdiff: DIFFERENT" : "pngdiff: all identical");
process.exit(anyDiffer ? 1 : 0);
