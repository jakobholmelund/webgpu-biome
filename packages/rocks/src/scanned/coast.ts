// Written by tools/scanned/catalogue.mjs from the bake: do not edit.
import type { ScannedAsset, ScannedSheet } from "./types.ts";

/** The picture sets, each shared by one or more things. */
export const COAST_SHEETS = {
  coastKarst: { name: "coastKarst", colour: new URL("./assets/coastKarst.colour.avif", import.meta.url).href, normal: new URL("./assets/coastKarst.normal.avif", import.meta.url).href, more: new URL("./assets/coastKarst.more.avif", import.meta.url).href },
  coastPavement: { name: "coastPavement", colour: new URL("./assets/coastPavement.colour.avif", import.meta.url).href, normal: new URL("./assets/coastPavement.normal.avif", import.meta.url).href, more: new URL("./assets/coastPavement.more.avif", import.meta.url).href },
  coastStack: { name: "coastStack", colour: new URL("./assets/coastStack.colour.avif", import.meta.url).href, normal: new URL("./assets/coastStack.normal.avif", import.meta.url).href, more: new URL("./assets/coastStack.more.avif", import.meta.url).href },
  slateSmall: { name: "slateSmall", colour: new URL("./assets/slateSmall.colour.avif", import.meta.url).href, normal: new URL("./assets/slateSmall.normal.avif", import.meta.url).href, more: new URL("./assets/slateSmall.more.avif", import.meta.url).href },
  coastTor: { name: "coastTor", colour: new URL("./assets/coastTor.colour.avif", import.meta.url).href, normal: new URL("./assets/coastTor.normal.avif", import.meta.url).href, more: new URL("./assets/coastTor.more.avif", import.meta.url).href },
  coastBeach: { name: "coastBeach", colour: new URL("./assets/coastBeach.colour.avif", import.meta.url).href, normal: new URL("./assets/coastBeach.normal.avif", import.meta.url).href, more: new URL("./assets/coastBeach.more.avif", import.meta.url).href },
  slateOutcrop: { name: "slateOutcrop", colour: new URL("./assets/slateOutcrop.colour.avif", import.meta.url).href, normal: new URL("./assets/slateOutcrop.normal.avif", import.meta.url).href, more: new URL("./assets/slateOutcrop.more.avif", import.meta.url).href },
  coastShore: { name: "coastShore", colour: new URL("./assets/coastShore.colour.avif", import.meta.url).href, normal: new URL("./assets/coastShore.normal.avif", import.meta.url).href, more: new URL("./assets/coastShore.more.avif", import.meta.url).href },
} as const satisfies Record<string, ScannedSheet>;

/** The rocks of the coast and the hills: chalk, limestone and slate. */
export const SCANNED_COAST = {
  limestoneBoulder: {
    name: "limestoneBoulder", sheet: COAST_SHEETS.coastKarst, stuff: "stone", moss: 1, grain: 0.55, mesh: new URL("./assets/limestoneBoulder.mesh", import.meta.url).href,
    size: 1.46113, bounds: { radius: 1.269, top: 1.468, under: 0.441, foot: 1.038 },
    levels: [{ vertices: 7005, corners: 35958, off: 0.00715 }, { vertices: 2364, corners: 10500, off: 0.00937 }, { vertices: 757, corners: 2700, off: 0.01691 }, { vertices: 264, corners: 660, off: 0.03402 }],
    top: { half: 1.1805, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIFMTMAAAAAAAAAAAAAAAAAAAAAAAAECA4zOzs0LAAAAAAAAAAAAAAAAAAABgsQFB8tPz83NS0wHxEAAAAAAAAAAAQOERkuLi80QkI+OTg0LiIUAAAAAAAAChAXHzg9QzhARENCQD03ODMwCgAAAAAHFx0nNEBGRkRCQ0NDQUA+Ojo2LgAAAAAWHikwP0dIR0RERUNBQUA/PTs5NgAAAAAbJi85RklIRkRCQkFBQD8+PTs5NygAAAAfKDdCSUhHRkRFRENCQEA+PTs5NzUAAAAnNTxESUlIR0dGRkVCQD4+PDs5NzUwABovNjxCSEhHR0dGRURCQD89PDo4NjMvABsvNDk/QURFRkZFRENBQD49Ozo3NDIpAAAnMDY6OjtCREREQ0JBQD48Ojg2MysiAAAAJjAvNTc6QUNCQkFAPz07OjczLCQgAAAAAAAjMjQ3PkFBQD8+PTs6NjYxLCMAAAAAAAAAGSIwOT4/Pj08Ozo3MTAtJx8AAAAAAAAAAAAAETs8OzcrNjYwLSoeAAAAAAAAAAAAAAAAAAcKCgoLCgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  limestonePavement: {
    name: "limestonePavement", sheet: COAST_SHEETS.coastPavement, stuff: "stone", moss: 1, grain: 0.55, mesh: new URL("./assets/limestonePavement.mesh", import.meta.url).href,
    size: 2.35992, bounds: { radius: 2.413, top: 0.262, under: 0.266, foot: 2.146 },
    levels: [{ vertices: 7291, corners: 38979, off: 0.00872 }, { vertices: 2631, corners: 12000, off: 0.01179 }, { vertices: 791, corners: 3000, off: 0.03387 }, { vertices: 176, corners: 726, off: 0.08219 }],
    top: { half: 2.3569, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIJBAAACQgIAAAAAAAAAAAAAAAAAAAICAgJCgoKCQkIAAAAAAAAAAAAAAACCQkKCQkKCgkKCQkIAAAICQAAAAAABAgJCQkKCQoJCwoKCgkJCgsLCggAAAAAAAcICQoKCgsLDAoLCgoJCQkLCgoAAAAICQgICQoKCgsLCwoLCwoJCQsMCwcABwkKCggJCQoLCgwNDAsLCwoKCgwMCwsACAkKCgUJCQoLCwwMDAsLCgoKCQkMDAsACAgLCwgJCQoLCwwMDAsKCgoKCQkMDAoAAAoLDAwJCgoLCwwMDAwLCgoJCQgLCwoJAAoLCwwJCQoLDAsMDAwMCgkJCAgLCwoKAAoLCwwJCgoKCgALDAwICgkICAgHCwoJAAgLCwwKCQkKCgoLCwsLCQgICAcHCAAAAAAKCwwMCQkJCQoLCwwLAAgIBwcHAAAAAAAKCwwNCAgJCQkDCwsLCwgIBwcAAAAAAAAKCwwMCAgICQkICwsKCgcAAAAAAAAAAAAAAAAABwgICAgJCgoJCQAAAAAAAAAAAAAAAAAAAAcHCAgDCQoJBgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  limestoneStack: {
    name: "limestoneStack", sheet: COAST_SHEETS.coastStack, stuff: "stone", moss: 1, grain: 0.55, mesh: new URL("./assets/limestoneStack.mesh", import.meta.url).href,
    size: 2.70322, bounds: { radius: 1.816, top: 2.714, under: 0.471, foot: 1.64 },
    levels: [{ vertices: 7496, corners: 38676, off: 0.01015 }, { vertices: 2654, corners: 11994, off: 0.01326 }, { vertices: 822, corners: 3000, off: 0.02525 }, { vertices: 273, corners: 720, off: 0.06534 }],
    top: { half: 1.4679, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHCQsLCgAAAAAAAAAAAAAAAAAAAwgYGW5xbm5yHAoAAAAAAAAAAAAAAAAHNTc3aW9wcoGCc3MDAQoNDg4QEAAAAAA2P056gICBgYKDg4AYGxwhIi4sERADAAg3PWB6gYGCgoOBg4UrNTlAPz4+IhELABk4TXR0goSEhIWDg4WFP0BBQT9AIxwKABo4U3R0hISFhYWDhIWDSUpLS0tCJB4HAAg4UHR1hIWFhoaEhIR0SkpLTExDJSABAAc4TXJ1hIWGh4eFhHZ1SktLTE1DQyACAAg5PnN0goaHh4V3dnZ2SUZCQEBCQx4DAAg5PWx2gYSGhoNzcHJAQUBAPkBCQyQCABs5Omx2d4GEhXxxXyI9Pz4/PjYtIyABFBw5OlxwcWyCg1w+Nxc7PTAsExMTExMAER0dOTpTXFx/XFkPDw0REhISEhIRAAAACh0eIzhQXF1dXBwQAAAAAAAAAAAAAAAACh0eJCUnJycmJhsQAAAAAAAAAAAAAAAAAAwdHyQlJiUlJhIRAAAAAAAAAAAAAAAAAAQdHiElJSUkERERAAAAAAAAAAAAAAAAAAEOHh8bDg8ODQYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  slateStack: {
    name: "slateStack", sheet: COAST_SHEETS.slateSmall, stuff: "stone", moss: 1, grain: 0.3, mesh: new URL("./assets/slateStack.mesh", import.meta.url).href,
    size: 1.0805, bounds: { radius: 0.874, top: 1.082, under: 0.308, foot: 0.754 },
    levels: [{ vertices: 5326, corners: 27000, off: 0.0024 }, { vertices: 2000, corners: 9000, off: 0.00478 }, { vertices: 739, corners: 2700, off: 0.00991 }, { vertices: 236, corners: 660, off: 0.02329 }],
    top: { half: 0.8696, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQMAAAAAAAAAAAAAAAAAAAAAAAAAAAAHR4eFhYFAQAAAAAAAAAAAAAAAAAAAAAeHiMjIyMWFxcSCQYAAAAAAAAAAAAAABwfIyMjJCQkJCQiGBgVAAAAAAAAAAAACzExMTEkJCQlJSUlJiUkCwAAAAAAAAALMTEyMjIyMjIyJSYmJiYlGQsAAAAAAAUyMjIyMjIzMzMzMTExMCclGg0AAAAAAjIyMjMzMzMzMzMzMTEyMSchGhANAAACIDMzMzMzMzQ0NDMxMTIxLCMeFBMDAAAdIDMzMzQ0NDQ0NDIyMjEsJR4XFA0DAAAdITQ0NDQ0NTU1MjIyMi0jHxcUDwMDAAAYITQ0NDU1NTUzMzMzLiUfFBUPBAMAAAAQHyI1NTU1NTQzMzMwJiAYFRUIAwAAAAAAGiM2NjY2NTM0NDEqIRgVFQgEAAAAAAAAGiMxNDY1NDQ0MSwiGhYWCQQAAAAAAAAAGhsfICoxMjIxLCIbFhYKBAAAAAAAAAAAAAAHCRodICsrJB0XFwsFAAAAAAAAAAAAAAAAAAAAAAAMFRcXFQkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  slateChips: {
    name: "slateChips", sheet: COAST_SHEETS.slateSmall, stuff: "stone", moss: 0.3, grain: 0.3, mesh: new URL("./assets/slateChips.mesh", import.meta.url).href,
    size: 0.54726, bounds: { radius: 0.549, top: 0.089, under: 0.005, foot: 0.461 },
    levels: [{ vertices: 3009, corners: 15000, off: 0.00211 }, { vertices: 1311, corners: 5400, off: 0.00289 }, { vertices: 521, corners: 1650, off: 0.00906 }, { vertices: 227, corners: 447, off: 0.02218 }],
    top: { half: 0.5472, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAICAQAAAAAAAAAAAAAAAAAAAAAAAAAAAgICAgAAAAAAAAAAAAAAAAAAAAAAAAAAAgICAgAAAAAAAAAAAAAAAAAAAAACAgICAgICAQAAAAAAAQAAAAAAAAAAAAICAgICAgIBAQECAgIBAQEAAAAAAAAAAQECAgICAgIBAQECAgECAgEAAAAAAAAAAAECAgIBAgEBAQECAQICAQEAAAAAAAAAAAECAgIBAQEBAQEBAAEBAQEBAAAAAAAAAAACAgICAgECAgEBAAAAAQIAAQAAAAABAQEAAQEDAwICAgIBAQAAAgIBAQEBAAABAQEBAQICAwMCAgEBAQAAAwMDBAEBAAEBAQEBAgICAwMCAQEBAwMDAwQEBAEBAAABAQECAgICAwIDAgIBAgMDAwQDAwEBAAAAAQEAAgICAgMDAgEBAgIDAwMDAwMAAAAAAAAAAQECAgMCAQABAgICAwMCAwMAAAAAAAABAQEBAQEBAAABAQIEBAMCAwMAAAAAAAABAQMDAwEBAgMAAwMEBAMDAwMAAAAAAAABAQMDAgIBAgMCAwMEAwMCAgAAAAAAAAABAQICAgIBAgQEAgICAwIAAAAAAAAAAAABAAICAgIBAgMEAgICAQAAAAAAAAAAAAABAAEBAQEAAQMAAQEBAAAAAAAAAAAAAAAAAAABAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  limestoneRubble: {
    name: "limestoneRubble", sheet: COAST_SHEETS.slateSmall, stuff: "stone", moss: 0.4, grain: 0.55, mesh: new URL("./assets/limestoneRubble.mesh", import.meta.url).href,
    size: 0.5262, bounds: { radius: 0.544, top: 0.192, under: 0.006, foot: 0.479 },
    levels: [{ vertices: 2337, corners: 12549, off: 0.00241 }, { vertices: 948, corners: 4500, off: 0.00333 }, { vertices: 366, corners: 1347, off: 0.01016 }, { vertices: 123, corners: 390, off: 0.04579 }],
    top: { half: 0.5262, cells: 24, step: 0.02, values: "AAAAAAAAAAABAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMEBAEBAQIAAAAAAAAAAAAAAAAAAAAAAAAEBAEBAQIAAAAAAAAAAAAAAAADBAQAAAABAQAFBAADBgYFAAAAAAAAAAADBAQAAAEAAAQFAwAEBgYGAwAAAAAAAAABAgIAAAEAAAMEAwAEBQUFBAAAAAAAAAAAAQEAAQEAAAADAwMDBAQEAwAAAAAAAAAABgYGAAAAAAAAAwMDBAMCAAAAAAAAAAAFBwcHAAAAAAMEBAMEBQMDAwACAgAAAAAGCQgIBwIAAAQFBQQFBQMFBQEBAQAAAQAHCQkIBgABAgUGBwUFBQUFBQAAAAAAAAAHCQkHBQEBAQUGBgUEBAUEBAAAAAAAAAAHCQgGAgIDAAMEBAEBAQQDAQAAAAAAAAAACAcDAgMDBAUFBQQCAQAAAAAABAUEAAAAAwQDAAAAAwYGBgUAAAAAAAAABQUEAAAAAwIEBwYAAwUFBQQAAAAAAAAABAQAAAAAAAAFCAcGAwQDAAAAAAAAAAAAAAAAAAAAAAAHBwcEAAAAAAAAAAAAAAEBAAAAAAAAAAAEBgYAAAAAAAAAAAAAAAEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAIDAAAAAAAAAAAAAAAAAAABAQAAAAAAAAEDAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  graniteTor: {
    name: "graniteTor", sheet: COAST_SHEETS.coastTor, stuff: "stone", moss: 1, mesh: new URL("./assets/graniteTor.mesh", import.meta.url).href,
    size: 3.4006, bounds: { radius: 1.717, top: 3.403, under: 0.505, foot: 1.592 },
    levels: [{ vertices: 7826, corners: 38958, off: 0.00494 }, { vertices: 2794, corners: 12000, off: 0.01224 }, { vertices: 909, corners: 3000, off: 0.02791 }, { vertices: 296, corners: 720, off: 0.09242 }],
    top: { half: 1.7113, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACxIRAAAAAAAAAAAAAAAAAAAAAAAMEBMWGBkaFQAAAAAAAAAAAAAAAAAAERQVFhgZGhsbGA8AAAAAAAAAAAAAAAASFhgYGBgaGxscGREAAAAAAAAAAAAAAAAUFxkZGBkaGhsbGDU3ODo6AAAAAAAAAAAVFxkZGBgYNTk5O1xfXjw8NgAAAAAAAAASFxgtLEmDhVVfYWNkY149OAAAAAAAAAAsNmqBmoeIiHpiY2RkZGE+OwAAAAAHUmiXnp+jpaWjiodjZGRkZWNKPREAMEWAhKKkpKWnqaimiol9ZGRmZmVgPxYANESAhaOmpqeoqamooomGZWVmZ2ZjPxoPMzdmhKOmp6eoqamppYqJZWZnZ2ZjPjsSMTZHhKOmp6ipqampp4qJZWZmZGI9PhkOADVGgqCnqKipqamopYmJYmJgOzoyGhUAADRDSoelpqampaOhiIZuLykaGBUOAAAAADI4S4SGnYeHh4eGcW8TGBgSAAAAAAAAAAs3S4GEhIOAazgmFxocHR0bAAAAAAAAAAA1SUtqazk3EBcaHB4fHx8cEgAAAAAAAAAANzk2AAAUGRwdHh8fHx8dGAAAAAAAAAAAAAAAAAAWHB0eHh4fHx4dAAAAAAAAAAAAAAAAAAAXHB0eHRwcHBYAAAAAAAAAAAAAAAAAAAARGh0cGBgUAAAAAAAAAAAAAAAAAAAAAAAAExcVAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  chalkBlock: {
    name: "chalkBlock", sheet: COAST_SHEETS.coastBeach, stuff: "stone", moss: 0.2, grain: 0.35, mesh: new URL("./assets/chalkBlock.mesh", import.meta.url).href,
    size: 0.93015, bounds: { radius: 0.799, top: 0.932, under: 0.243, foot: 0.667 },
    levels: [{ vertices: 4955, corners: 27000, off: 0.00161 }, { vertices: 1751, corners: 9000, off: 0.00366 }, { vertices: 577, corners: 2700, off: 0.00866 }, { vertices: 170, corners: 660, off: 0.01835 }],
    top: { half: 0.7175, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAADhEPAAAAAAAAAAAAAAAAAAAAAAAAAAAAHR4eFxYVAAAAAAAAAAAAAAAAAAAAHyAgISIiFxYWAAAAAAAAAAAAAAAAJCQlJSUlJSQjIxciIQAAAAAAAAAAIScmKCgoJycmJSQjIyMjIgAAAAAAABccJikqKSkpKCcnJiUkIyQjIgAAAAAADBciKSsrKyspKCgnJyYlJCMkIwAAAAAIDhkkLCwsLCwrKigoJycmJSQkJCAAAAAJFRomLS0tLSwsKikpKCcmJiYlJCEdAAALFxkjLC0tLS0sKyopKSgnJycmJSEQAAQPFhUhKy0tLS0sLCsqKSgoKCgnJh4SAAcRFiUqKywtLS4tLSwrKiopKSgoJhYAAAkSHCYqKywsLC4uLiwrKysqKSkoJhMAAAoUHicpKisrLCwuLi4sKysrKiopHQUAAAYVIicoKSorLCwtLi4tLSwsKyspGAIAAAATJicnKCkqKysrLC4uLS0sLCskFQAAAAAUGyMmJygpKiorLC0uLi0tLCwaCgAAAAACGBokJScoKCgpKissLScuLSwWAAAAAAAAERISHR0hJSUoKCgjIiItLRsAAAAAAAAACQsNFRcYGh0hIyQjIx4WFgAAAAAAAAAAAAEHBxEREhAODg0NAAAAAAAAAAAAAAAAAAAAAAQGDAwKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  flints: {
    name: "flints", sheet: COAST_SHEETS.coastBeach, stuff: "stone", moss: 0.15, grain: 0.2, mesh: new URL("./assets/flints.mesh", import.meta.url).href,
    size: 0.37207, bounds: { radius: 0.405, top: 0.084, under: 0.006, foot: 0.34 },
    levels: [{ vertices: 2134, corners: 10581, off: 0.00111 }, { vertices: 941, corners: 3900, off: 0.0022 }, { vertices: 375, corners: 1200, off: 0.00868 }, { vertices: 137, corners: 327, off: 0.08795 }],
    top: { half: 0.3721, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBAAAAAAIBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAICAQAAAAAAAQAAAAAAAAAAAAAAAAAAAQICAAAAAAAAAAAAAAAAAAAAAAAAAAABAgIBAAAAAAAAAAAAAAAAAAAAAAAAAAIDAgIAAAABAAAAAAAAAAAAAAAAAAAAAQMEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgQEAAAAAAAAAAABAQAAAAAAAQAAAAAAAQMDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQEBAQEAAAAAAAAAAAAAAAAAAAAAAAAAAgMBAgICAAAAAAAAAAAAAAAAAAEBAgIBAgIBAgICAAAAAAAAAAAAAgIBAAEBAQMEBAEAAAICAAAAAAAAAAACAgMDAwIAAAMEBAAAAAEBAAEBAAAAAAACAwMDAwMAAAAAAAACAgAAAAEBAAAAAgIAAAICAwMAAAAAAAADAwMAAAAAAAACAgICAAAAAAAAAAAAAAAAAwMCAAAAAAACAgIAAAAABAMDAAAAAAAAAAIAAAAAAAAAAAAAAAADAwQEBAAAAAAAAAAAAAAAAAAAAAAAAAACAwMDAwAAAAAAAQEAAAAAAAAAAAAAAAAAAAEBAQAAAAAAAQEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  seaCobbles: {
    name: "seaCobbles", sheet: COAST_SHEETS.coastBeach, stuff: "stone", moss: 0.12, grain: 0.35, mesh: new URL("./assets/seaCobbles.mesh", import.meta.url).href,
    size: 0.49578, bounds: { radius: 0.51, top: 0.129, under: 0.006, foot: 0.468 },
    levels: [{ vertices: 2349, corners: 12540, off: 0.0013 }, { vertices: 975, corners: 4497, off: 0.00337 }, { vertices: 361, corners: 1347, off: 0.01291 }, { vertices: 155, corners: 387, off: 0.04751 }],
    top: { half: 0.494, cells: 24, step: 0.02, values: "AAAAAAAAAAACAgMDAAACAgEAAAAAAAAAAAAAAAAAAAACAwMDAgMEBAMAAAAAAAAAAAAAAAAAAAACAwMDAwQEBAMAAAAAAAAAAAAAAAACAQEBAgIAAwQEBAMAAAAAAAAAAAAAAAACAgIDAwEAAAQEAwAAAAAAAAAAAAAAAAACAQMEAwUEAwAAAQEAAAAAAAAAAAICAgIDAwMEBQYFBAQEBAQEBQUEAAAAAAICAgIDBAADBQYGBAQFBQQFBQUEAAAAAAICAgAFBgUDAwUFBAUFBAMFBQUEAAAAAAAAAAAFBgYDAwQEBAQEBAIEBQUEAAAAAAEBAAAFBgYAAAQDAgMDAAADBAQDAAAAAAEBAQACBAQAAAAEBAQAAAMDAAAAAAEAAAECAgIDAwMCAAMFBQUEAAMDAAAAAgIBAAABAwUFBQMCAAIFBQUEAAMDAAAAAgIBAAAABAUGBQMAAAAEBQUEAAAAAAAAAAAAAAAAAwQFBQMAAAAABAQEAAEAAAAAAAAAAAABAgMEBAAAAQEAAAAFBgUAAAABAQEAAAECAwMAAAAAAAEAAAUGBgYAAAACAgEAAAACAwMAAAAAAAAABAYGBgUAAAACAgAAAAAAAAAAAAAAAAAAAwYGBgAAAAAAAAAAAAAAAAABAAAAAAAAAAQEAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  slateOutcrop: {
    name: "slateOutcrop", sheet: COAST_SHEETS.slateOutcrop, stuff: "stone", moss: 1, grain: 0.3, mesh: new URL("./assets/slateOutcrop.mesh", import.meta.url).href,
    size: 1.78447, bounds: { radius: 1.841, top: 1.542, under: 0.351, foot: 1.545 },
    levels: [{ vertices: 9140, corners: 42000, off: 0.00332 }, { vertices: 3539, corners: 13500, off: 0.0059 }, { vertices: 1223, corners: 3600, off: 0.01373 }, { vertices: 402, corners: 840, off: 0.06583 }],
    top: { half: 1.7844, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABBgsRCgAAAAAAAAAAAAAAAAAAAwcLDQkEEBYZFQAAAAAAAAAAAAAAAAESFxQREBMWFg8SDw8AAAAAAAAAAAIIDQ8UGRUTGBgXFRUTEQ8TFwAAAAAADxUYFA8WFBYYGBUUFhYZHiETFhEAAAAAABcXCQ0RFBYWGx0dHCAkJCIbHB8AAAgLDRIWGhkYFxEOHh4cGhkeISYrMTMXAA0dHRwbFhQTDhMWGx0hIyouMzMzMzIZBQgUFxcUFxscHyMnKysoJTIxMDAiHhwWFxkcHyEkKCokKzUzMC4sLy0qJyMeGgAAGh0gJSgsLiwxNTk8P0I7MCsqLC4oFQAAAAAAAyQpLjM5PkNIS0g6NzM0Mi4pGAAAAAMPEx8lKjA2O0FHS0U8NjQzGRweHAAAAAAdHR4fHh8iJicrSjA1NTYlAAIAAAAAAAIbGhsQHB8hIyYoKy4wMjQmAAAAAAAAAAAAAAAAFhYgIiUAAAAABgEAAAAAAAAAAAAAAAAAEhUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  seaBoulder: {
    name: "seaBoulder", sheet: COAST_SHEETS.coastShore, stuff: "stone", moss: 0.35, grain: 0.55, mesh: new URL("./assets/seaBoulder.mesh", import.meta.url).href,
    size: 1.13961, bounds: { radius: 1.152, top: 1.14, under: 0.366, foot: 1.022 },
    levels: [{ vertices: 4045, corners: 21636, off: 0.00356 }, { vertices: 1823, corners: 9000, off: 0.00399 }, { vertices: 621, corners: 2700, off: 0.00699 }, { vertices: 191, corners: 660, off: 0.0187 }],
    top: { half: 1.0998, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAYFxUUEQ0MCQAAAAAAAAAAAAAAAAAAGiEiIB4cGhcUEhAPCgAAAAAAAAAAABIdJSssKSYkIR4dHBsYFQAAAAAAAAAAGCEpMjMyLy0rKCclIyAdGhYAAAAAABAcJS40NTQzMTAvLSwqKSYjHxwAAAAAFSAoMTY2NjU0MjEwLi0sKyknJB4SAAAeJS0yNjc3NzU0MzEwLy4sKyknJR8XABwlLTIyODk4NzY0MzIxMC4sKiknJR8YAB0lLTM2ODk5NTIyMjIyMCsrKigmJCAZAB0lLTM2ODg0MTAwMTIyMS8sKiknJSAZABskLTE0NjQyMC8wMjMzMS8tKyknJCEYABkhKzEzNTQxMDEzNTU0MjAuLCooJBwAABUeJzAyNDQzMzQ2NzY0MjAvLSsoHw4AABIcJS4xMjQ0NTc3NzY0MjEvLSofEQAAAAAZIisuMDEyNDU2NjU0MjEvLCEUAAAAAAAWHygrLC0uMDEzNDQzMjAtIxYAAAAAAAAAHSUnKCgqKy0uLzExMC0nGQsAAAAAAAAAGCAiIyQlJykqKywsKSQbDgAAAAAAAAAAAAAeHyAhIyQjBwMBAgMDAAAAAAAAAAAAAAAAABYXAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
} as const satisfies Record<string, ScannedAsset>;
export type ScannedCoastName = keyof typeof SCANNED_COAST;
