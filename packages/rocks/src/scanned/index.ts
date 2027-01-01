// `webgpu-rocks/scanned`: rocks, stones and deadwood from photo scans, for a picture taken from a metre away.
// Kept apart from `webgpu-rocks` itself, so that a page which does not use them does not ship their pictures.

export { type ScannedName, SCANNED } from "./catalogue.ts";
export { type ScannedCliffsName, CLIFFS_SHEETS, SCANNED_CLIFFS } from "./cliffs.ts";
export { type ScannedCoastName, SCANNED_COAST } from "./coast.ts";
export { type ScannedDesertName, SCANNED_DESERT } from "./desert.ts";
export {
  DEFAULT_SCANNED_DETAIL, MAX_SCANNED_ASSETS, type ScannedDetail, type ScannedEnvironment, type ScannedRocks, type ScannedRocksOptions, type ScannedWorld, createScannedRocks,
} from "./engine.ts";
export {
  type GroupOptions, type ScannedCollider, type ScannedCover, type ScannedPlacement, type StrewOptions, createScannedCollider, dice, packScannedRocks, scannedCover, scannedGroup, strewScanned,
} from "./place.ts";
export { type PlainRock, type PlainRockLevel, type PlainRockOptions, type PlainRockPicture, type PlainRockSource, type ReadPicture, plainRock } from "./plain.ts";
export { SCANNED_STRIDE, type ScannedAsset, type ScannedLevel, type ScannedSheet } from "./types.ts";
