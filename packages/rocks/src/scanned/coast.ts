// Written by tools/scanned/catalogue.mjs from the bake: do not edit.
import type { ScannedAsset, ScannedSheet } from "./types.ts";

/** The picture sets, each shared by one or more things. */
export const COAST_SHEETS = {
  coastKarst: { name: "coastKarst", colour: new URL("./assets/coastKarst.colour.avif", import.meta.url).href, normal: new URL("./assets/coastKarst.normal.avif", import.meta.url).href, more: new URL("./assets/coastKarst.more.avif", import.meta.url).href },
  coastPavement: { name: "coastPavement", colour: new URL("./assets/coastPavement.colour.avif", import.meta.url).href, normal: new URL("./assets/coastPavement.normal.avif", import.meta.url).href, more: new URL("./assets/coastPavement.more.avif", import.meta.url).href },
  coastStack: { name: "coastStack", colour: new URL("./assets/coastStack.colour.avif", import.meta.url).href, normal: new URL("./assets/coastStack.normal.avif", import.meta.url).href, more: new URL("./assets/coastStack.more.avif", import.meta.url).href },
} as const satisfies Record<string, ScannedSheet>;

/** The rocks of the coast and the hills: chalk, limestone and slate. */
export const SCANNED_COAST = {
  limestoneBoulder: {
    name: "limestoneBoulder", sheet: COAST_SHEETS.coastKarst, stuff: "stone", moss: 1, mesh: new URL("./assets/limestoneBoulder.mesh", import.meta.url).href,
    size: 1.46113, bounds: { radius: 1.269, top: 1.468, under: 0.441, foot: 1.038 },
    levels: [{ vertices: 6522, corners: 35958, off: 0.00681 }, { vertices: 2073, corners: 10494, off: 0.00889 }, { vertices: 618, corners: 2700, off: 0.01715 }, { vertices: 182, corners: 660, off: 0.03759 }],
    top: { half: 1.18, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIFMjMAAAAAAAAAAAAAAAAAAAAAAAAFCQ4zOzsmLAAAAAAAAAAAAAAAAAAABwsQFB4tPz82NS0wHxEAAAAAAAAAAAQOERkuLi80QkI+OTg0LSgVAAAAAAAACg8XHzc+RDlARENCQD03OTMwCwAAAAAHFh4nNEBGRkRCQ0NDQUA+Ojo2LgAAAAAVHikwP0dIR0RERURBQUA/PTs5NgAAAAAbJy85RkhIRkRCQkFBQD8+PTs5NxYAAAAgKTZCSUhHRkRFQ0NCQEA+PTs5ODUAAAAnNTxESUlIR0dGRkRCQD4+PDs5NzUwABovNjxCSEhHR0ZGRURCQT89PDo4NjMvABsvNDk/QkRFRkZFRENBQD49Ozo3NDIpAAAmMTY6OjtCREVEQ0JBQD48Ojg2NCsiAAAAJjAvNDc6QUNCQkFAPj08OjczLCUgAAAAAAAjMjM3PkFBQD8+PTs6NzYxKyQAAAAAAAAAGSIvOT4/Pj08Ozo3MjAuJx4AAAAAAAAAAAAAETs7OzcsNTUxLSoeAAAAAAAAAAAAAAAAAAgKCgoLCgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  limestonePavement: {
    name: "limestonePavement", sheet: COAST_SHEETS.coastPavement, stuff: "stone", moss: 1, mesh: new URL("./assets/limestonePavement.mesh", import.meta.url).href,
    size: 2.35992, bounds: { radius: 2.413, top: 0.262, under: 0.266, foot: 2.146 },
    levels: [{ vertices: 7233, corners: 38979, off: 0.00821 }, { vertices: 2562, corners: 11997, off: 0.01111 }, { vertices: 696, corners: 2997, off: 0.0559 }, { vertices: 232, corners: 1314, off: 0.42641 }],
    top: { half: 2.3569, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMJBAAACQgIAAAAAAAAAAAAAAAAAAAICAgJCgoKCQkIAAAAAAAAAAAAAAACCQkKCQkKCgoKCQkIAAAICQAAAAAABAgJCQkKCQoJCwoKCgkJCgsLCggAAAAAAAcICQkKCgsLDAoLCgoJCQkLCwoAAAAICQgICQoKCgsLCwoLCwoJCQsMCwcABwkKCggJCQoLCgwNDAsLCwoKCQwMCwsACAkKCgUJCQoLCwwMDAsLCgoKCgkMDAsACAgLCwgJCQoLCwwMDAsKCgoKCQkMDAoAAAoLDAwJCgoLCwwMDAwLCgoJCQgLCwoJAAoLCwwJCQoLDAsMDAwMCgkJCAgLCwoKAAoLCwwJCgoKCgALDAwICQkICAgHCwoJAAgLCwwLCQkKCgoLCwsLCQgICAcHCAAAAAAKCwwMCQkJCQoLDAwLAAgIBwcHAAAAAAAKCwwNCAgJCQkDCwsLCwgIBwcAAAAAAAAKCwwMCAgICQkICwsKCgcAAAAAAAAAAAAAAAAABwgICAkJCgoJCQAAAAAAAAAAAAAAAAAAAAcHCAgDCQoJCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  limestoneStack: {
    name: "limestoneStack", sheet: COAST_SHEETS.coastStack, stuff: "stone", moss: 1, mesh: new URL("./assets/limestoneStack.mesh", import.meta.url).href,
    size: 2.70322, bounds: { radius: 1.816, top: 2.714, under: 0.471, foot: 1.64 },
    levels: [{ vertices: 7492, corners: 38676, off: 0.0097 }, { vertices: 2646, corners: 11994, off: 0.01279 }, { vertices: 812, corners: 2994, off: 0.02675 }, { vertices: 254, corners: 720, off: 0.08225 }],
    top: { half: 1.4679, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHCQsLCgAAAAAAAAAAAAAAAAAAAwgYGW5xbm5yHAoAAAAAAAAAAAAAAAAHNTc3aW9wcoGCc3MDAQoNDg4QEAAAAAA2P056gICBgYKDg4AYGxwhIi4sERADAAg3PWB6gYGCgoOBg4UrNTlAPz4+IhELABk4TXR0goSEhIWDg4WFP0BBQT9AIxwKABo4U3R0hISFhYWEhIWDSUpLS0tCJB4HAAg4UHR1hIWFhoaEhIR0SkpLTExDJSABAAc4TXJ1hIWGh4eFhHZ1SktLTE1DQyACAAg5PnN0goaHh4V3dnZ2SUZCQEBCQx4DAAg5PWx2gYSGhoNzcHJAQUBAPkBCQyQCABs5Omx2d4GEhXxxXyI9Pz4/PjYtIyABFBw5OlxwcWyCg1w+Nxc7PTAsExMTExMAER0dOTpTXFx/XFkPDw0REhISEhIRAAAACh0eIzhQXF1dXBwQAAAAAAAAAAAAAAAACh0eJCUnJycmJhsQAAAAAAAAAAAAAAAAAAwdHyQlJiUlJhIRAAAAAAAAAAAAAAAAAAQdHiElJSUkERERAAAAAAAAAAAAAAAAAAEOHh8bDg8ODQYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
} as const satisfies Record<string, ScannedAsset>;
export type ScannedCoastName = keyof typeof SCANNED_COAST;
