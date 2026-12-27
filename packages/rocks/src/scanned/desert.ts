// Written by tools/scanned/catalogue.mjs from the bake: do not edit.
import type { ScannedAsset, ScannedSheet } from "./types.ts";

/** The picture sets, each shared by one or more things. */
export const DESERT_SHEETS = {
  desertBoulder: { name: "desertBoulder", colour: new URL("./assets/desertBoulder.colour.avif", import.meta.url).href, normal: new URL("./assets/desertBoulder.normal.avif", import.meta.url).href, more: new URL("./assets/desertBoulder.more.avif", import.meta.url).href },
  lavaColumns: { name: "lavaColumns", colour: new URL("./assets/lavaColumns.colour.avif", import.meta.url).href, normal: new URL("./assets/lavaColumns.normal.avif", import.meta.url).href, more: new URL("./assets/lavaColumns.more.avif", import.meta.url).href },
  lavaFlow: { name: "lavaFlow", colour: new URL("./assets/lavaFlow.colour.avif", import.meta.url).href, normal: new URL("./assets/lavaFlow.normal.avif", import.meta.url).href, more: new URL("./assets/lavaFlow.more.avif", import.meta.url).href },
  desertLedge: { name: "desertLedge", colour: new URL("./assets/desertLedge.colour.avif", import.meta.url).href, normal: new URL("./assets/desertLedge.normal.avif", import.meta.url).href, more: new URL("./assets/desertLedge.more.avif", import.meta.url).href },
  desertLoose: { name: "desertLoose", colour: new URL("./assets/desertLoose.colour.avif", import.meta.url).href, normal: new URL("./assets/desertLoose.normal.avif", import.meta.url).href, more: new URL("./assets/desertLoose.more.avif", import.meta.url).href },
  lavaFallen: { name: "lavaFallen", colour: new URL("./assets/lavaFallen.colour.avif", import.meta.url).href, normal: new URL("./assets/lavaFallen.normal.avif", import.meta.url).href, more: new URL("./assets/lavaFallen.more.avif", import.meta.url).href },
  desertHoodoo: { name: "desertHoodoo", colour: new URL("./assets/desertHoodoo.colour.avif", import.meta.url).href, normal: new URL("./assets/desertHoodoo.normal.avif", import.meta.url).href, more: new URL("./assets/desertHoodoo.more.avif", import.meta.url).href },
} as const satisfies Record<string, ScannedSheet>;

/** The rocks of the dry lands: red sandstone, and what volcanoes leave. */
export const SCANNED_DESERT = {
  sandstoneBoulder: {
    name: "sandstoneBoulder", sheet: DESERT_SHEETS.desertBoulder, stuff: "stone", moss: 0.5, grain: 0.2, mesh: new URL("./assets/sandstoneBoulder.mesh", import.meta.url).href,
    size: 1.71877, bounds: { radius: 1.656, top: 1.721, under: 0.296, foot: 1.509 },
    levels: [{ vertices: 6921, corners: 35997, off: 0.00105 }, { vertices: 2253, corners: 10497, off: 0.00325 }, { vertices: 673, corners: 2697, off: 0.01256 }, { vertices: 199, corners: 660, off: 0.03221 }],
    top: { half: 1.5898, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHExIGAAAAAAAAAAAAAAAAAAAAAAAAABsaFhMREAEAAAAAAAAAAAAAAAAAAAAYKSooIx8YERAOAAAAAAAAAAAAAAAAFSEvMzQ0MiwoIhsVDw0AAAAAAAAAABkeJzA6Pj4+Pjs2Mi0lHxoUDQAAAAAOICApOD9DRUZGRkRBPjw2MCkfFwAAACIhIS48QkZJSktLS0lHRURBPTYrGwwAACIoMz1DR0pNTk9PTkxLSkhGQj0xIw0AACw0PEJIS05QUVFRUE9OTEpJRkI3JhQAADE4P0ZLT1FSU1NTUlBPTUxLSEM3KRkLADE7Q0lOUVNUVFRUUlFQTk1LSEM4KRwNADA8REpPU1VVVVVUU1FQT01LSEAzJhwNAC48RUtQU1VWVlVVU1JRT01KRDouIBUOACo5REtPU1VWVlZVVFJRTktGOy8fExAOAAAxPkhOUVNUVVVUU1JPS0Y2LB4TEQ8AAAAALztDSk5RUlNTUk9LQzkqHhQTBgAAAAAAAAAwOEBHS01NTEdANSodFgUAAAAAAAAAAAAAACw1Oj4/PTkxKBwXAAAAAAAAAAAAAAAAAAAAKTAyMi0lGgAAAAAAAAAAAAAAAAAAAAAAAAAlJiAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  basaltColumns: {
    name: "basaltColumns", sheet: DESERT_SHEETS.lavaColumns, stuff: "stone", moss: 1, grain: 0.28, mesh: new URL("./assets/basaltColumns.mesh", import.meta.url).href,
    size: 3.16094, bounds: { radius: 1.671, top: 3.162, under: 0.295, foot: 1.502 },
    levels: [{ vertices: 9884, corners: 42000, off: 0.00139 }, { vertices: 3852, corners: 13500, off: 0.00322 }, { vertices: 1295, corners: 3600, off: 0.00858 }, { vertices: 480, corners: 897, off: 0.03605 }],
    top: { half: 1.6525, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACNHAAA/YAA7d3Y0YnwADgAAAAAAAAAAOFlbXFtmZmZ4eXmPlpWVlZubAAAAAAAAOFpbXFxmZWZ5enqSlZSVm5qaAAAAAAA0NVlbXFxmZmd5eXmNlpWVm5mZQwoAAAA1NTVZWn19jo+Pjp6enXJympqaVldXAAA1NTU1fn19jo+Pj56dnXFxcZubVldYAAA0NTUtfn59g4+Pjp6dnZ1xenp6WFlaAAAANCwsLX59fI2OcnGdnZt6enl6emcAAAAAASwsLTMzM3BycnGAf3+Aenp6emdnAAAAACwtMUAzQkJwcIGAf3+Aenp6Z2ZmAAAAAABRU1JSQkFBZYqKiYlJSUlmZmZlAAAAAABNU1JSQUBBSIqKiYlJSUk7O2VlAAAAABMTU1NTQkFCQ4mJiUhISDo7OzsAAAAAFBMTFVRUIiIlJiYjIiNIAAAAAAAAAAAAAxUVFSMjIiEmJiYiIiMAAAAAAAAAAAAAAAAAABEjIiEmJiYiIyMAAAAAAAAAAAAAAAAAAAAiIgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  lavaRope: {
    name: "lavaRope", sheet: DESERT_SHEETS.lavaFlow, stuff: "stone", moss: 1, grain: 0.25, shine: 0.45, mesh: new URL("./assets/lavaRope.mesh", import.meta.url).href,
    size: 1.71911, bounds: { radius: 1.735, top: 0.385, under: 0.115, foot: 1.572 },
    levels: [{ vertices: 5399, corners: 30000, off: 0.00099 }, { vertices: 1862, corners: 9600, off: 0.00272 }, { vertices: 581, corners: 2700, off: 0.0089 }, { vertices: 164, corners: 657, off: 0.03075 }],
    top: { half: 1.7191, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAABAUFBQACBAMAAwkKCQYAAAAAAAAAAAQEBQQICQoMDQ0LCg0NDQ0HAAAAAAABBggIBgoMDw4PEBAODw8PDg0KAAAAAAMGBwkICQoNDhAQDxAQERAQEAwLAAAAAwYGBwcHCAoLDQ8RERAQEhMQEA4KBwAAAwYGBwcGCAkLDQ8QDxAQEhMSEA8KCAAAAgYHBwcHBgoLDg4QEA8REBMSEA4JBwAAAAUHCQgHCQkMDg4QEA8PDxIREQ4KBgAAAAMICAcICQoNDg8QEA0PDhESEg4MCAAAAAEECAkJCQsMDxAQDg8PERATEQ4MCAAAAAADBggJCgsNEA8ODw8OEA8QDgwKBAAAAAAAAgYHCQsLDQ4PDw4MDQ0NCwsJAAAAAAAAAAACBQcGCAkKCgkGBgcJCQYAAAAAAAAAAAAAAAQGBgYGAgAAAAAAAAAAAAAAAAAAAAAAAAAAAwMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  lavaBlock: {
    name: "lavaBlock", sheet: DESERT_SHEETS.lavaFlow, stuff: "stone", moss: 1, grain: 0.5, mesh: new URL("./assets/lavaBlock.mesh", import.meta.url).href,
    size: 1.0023, bounds: { radius: 1.004, top: 0.879, under: 0.197, foot: 0.82 },
    levels: [{ vertices: 5700, corners: 30000, off: 0.00198 }, { vertices: 2008, corners: 9600, off: 0.00589 }, { vertices: 661, corners: 2700, off: 0.01466 }, { vertices: 212, corners: 657, off: 0.03554 }],
    top: { half: 1.0023, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFDg8RFRASHB0dAAAAAAAAAAAAAAAABgoRFxgcHx8kKCclIwAAAAAAAAAAAAAACg8WGBwgIiUoKSgmIxAAAAAAAAAAAAAAEBkbHiEjJScqKiknHBkUBQAAAAAAAAAAERsfICIkJSgqKSgnIRsZGBoOAAAAAAAAERkgISIkJCgrKignJB8dHB4PCQUAAAAACxsfIiIlJSQsKyomJSEfICENDAYAAAAADBYgIyUlJikrKyolJCEgIh8WDAQAAAAADhYgIiMlJyorKyokIyEhIiAaBQAAAAAACxMdHiAgJykrKigjIiEgHx8ZBgAAAAAAAA4QHB4gIiYoJyYkIiAgHxYAAAAAAAAAAAwPExoeISElJyYkIyIgEgAAAAAAAAAAAAANEBUbICIkJiYjIyEXAAAAAAAAAAAAAAAFBw8VGxwkJiUjIAAAAAAAAAAAAAAAAAAAAAcGAw8SIyIhAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  sandstoneLedge: {
    name: "sandstoneLedge", sheet: DESERT_SHEETS.desertLedge, stuff: "stone", moss: 0.5, grain: 0.2, mesh: new URL("./assets/sandstoneLedge.mesh", import.meta.url).href,
    size: 2.7949, bounds: { radius: 2.949, top: 1.393, under: 0.344, foot: 2.625 },
    levels: [{ vertices: 9204, corners: 41997, off: 0.00194 }, { vertices: 3443, corners: 13500, off: 0.00423 }, { vertices: 1138, corners: 3597, off: 0.01164 }, { vertices: 389, corners: 900, off: 0.06267 }],
    top: { half: 2.793, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAGBywtLi8uDQwAAAAfICEiIyUkJSgrQUEMLDEyMTAwDQ0AACAjJCUmJygpKj5AQUJDQ0VFMzQxMA0AACIjJDEzNDU2PD4/QEFCQ0RFQEBCQg0AAB0jJDEzNTY2PD4/QEFCQ0RFQEFCQw0MAB0jJDIzNDU2OT0/QEFCQkNEQUBBQgwNAB0wMDEzMzQ1Njc4Ojs7QkNEP0BBQAwMABwvMDEyMzQ1Njc4OTo7QkM+Pj9ALgwMABscLzAxMjM0NTc4OTo7PD09PTI+LQwMAAAcHiIpMjM0NTY3ODo7PDw9NSwtIAsMAAAAAAAeKDMhAAA3ODkDBAU8KhsJCgsLAAAAAAAAAAAAAAAAAQAAAAAGBgAACQoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  sandstoneBlock: {
    name: "sandstoneBlock", sheet: DESERT_SHEETS.desertLoose, stuff: "stone", moss: 0.5, grain: 0.2, mesh: new URL("./assets/sandstoneBlock.mesh", import.meta.url).href,
    size: 1.02334, bounds: { radius: 1.054, top: 0.862, under: 0.157, foot: 0.773 },
    levels: [{ vertices: 3455, corners: 17997, off: 0.00093 }, { vertices: 1267, corners: 5997, off: 0.00228 }, { vertices: 432, corners: 1800, off: 0.0058 }, { vertices: 146, corners: 480, off: 0.0108 }],
    top: { half: 1.0222, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKSgfDgAAAAAAAAAAAAAAAAAAAAAAJykqKikkFAgAAAAAAAAAAAAAAAAAACMmKCkqKiknHg8AAAAAAAAAAAAAABEiJCUmJygpKiopJBQIAAAAAAAAAAAeHyEiIyUmJygpKisrJx4MAAAAAAAAHR4eHyAiIyQlJicoKisrKCQWCAAAAAAAHB0eHyAhIiMkJicoKSopKScfDAAAAAAAGx0dHh8gISIkJCYnKCkqKiklFggAAAAAABwdHh8gISIjJCUmKCkqKiooHw8AAAAAABodHh8fICEiIyUmJygqKiopJBYIAAAAABYdHh8fICEiIyUmJygpKioqKB8PAAAAAAAcHR4fICAhIyQmJicpKioqKSEAAAAAAAAaHR4fICAhIiQlJicoKSkcAAAAAAAAAAAYGx0eHyAhIiMkJSUAAAAAAAAAAAAAAAAAEBscHR4fIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  sandstoneSlabs: {
    name: "sandstoneSlabs", sheet: DESERT_SHEETS.desertLoose, stuff: "stone", moss: 0.5, grain: 0.2, mesh: new URL("./assets/sandstoneSlabs.mesh", import.meta.url).href,
    size: 1.08972, bounds: { radius: 1.162, top: 0.256, under: 0.025, foot: 0.889 },
    levels: [{ vertices: 4112, corners: 18000, off: 0.00188 }, { vertices: 1764, corners: 6600, off: 0.00348 }, { vertices: 722, corners: 2100, off: 0.0077 }, { vertices: 356, corners: 900, off: 0.03645 }],
    top: { half: 1.0894, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIBAAABAAAAAAAAAAAAAAAAAAAAAAAABAUEAAAAAAAAAAAAAAAAAAAAAAAAAAAABgYGBAAAAAAAAAAAAAAAAAAAAAAAAgAEBwcHBgQCAwQAAAAAAAAAAAAAAAACAwQICAgIBwcDAwUFAAABAAAAAAAAAAIDAwQJCQkJCAgDBQUFBQICAgAAAAAAAAIDBAQKCgoKCgkJBQUFBQICAgAAAAAAAQMDBAoLCwsLCwoKBQUFBQICAgEAAAAAAgMDBAwMDAwMCwkFBQUFBQICAgIAAAAAAgMEBAUMDQwHAwUFBQUFAwICAgIAAAAAAAMEBQUGBwcFBgUFBQUFAAICAgICAAAAAAAEBQsKBwMDBQUFBQUFAAICAgICAAAAAAAABQkKCQcAAwYHBQUFAAICAgICAAAAAAAAAAAJCAcGAAUGAwAAAAAAAAAAAAAAAAAAAAAHBwYFBAIAAAAAAAAAAAAAAAAAAAAAAAAHBgUEAwAAAAAAAAAAAAAAAAAAAQEAAAAABQQDAQAAAAAAAAAAAAAAAAAAAQEAAAAABAMDAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  sandstoneRubble: {
    name: "sandstoneRubble", sheet: DESERT_SHEETS.desertLoose, stuff: "stone", moss: 0.5, grain: 0.2, mesh: new URL("./assets/sandstoneRubble.mesh", import.meta.url).href,
    size: 0.94794, bounds: { radius: 1.164, top: 0.194, under: 0.013, foot: 0.802 },
    levels: [{ vertices: 3351, corners: 15000, off: 0.00219 }, { vertices: 1471, corners: 5400, off: 0.00479 }, { vertices: 641, corners: 1650, off: 0.01365 }, { vertices: 308, corners: 450, off: 0.04574 }],
    top: { half: 0.9459, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFBAAAAAAAAAAAAAAAAAAAAAAABAIAAAUFBQQAAAAAAAAAAAAAAAAAAAAABAQAAwAFBQUAAAAAAAAAAAAAAAAAAAYGBQQAAAAAAAAAAAAAAAAAAAAAAAAAAAcHBwAJCQAAAAAAAAIAAAAAAAAAAAUFAAcHBwAJCQIEBQUFAAIDAwAAAAAABAYGAgIABwAAAgIFBQUFAAMDAwAAAAEAAAYFAAADAwAABQQCAwAFAgMDAwAAAgIAAAAAAAYABAACAAACAwAAAAAAAAAAAgICAAAAAQcGBAAAAAAEBQAAAAMEBAAAAAAAAAAEBAQAAAAEBQAGBgAAAAQEBQUAAAAAAAAEBQQEAAMEBQYHAAMCAAQEBAQAAAAAAAAEBAQEAAICBgYFAAADAAEAAAAAAAAAAAAABAAAAAMCAAUEAAADAAAAAAAAAAAAAAMDAAAGBwQEBAAAAAAAAAAAAAAAAAAAAAACAgADAwAAAAAAAAMCBAAAAAAAAAAAAAACAgACAwMAAAAAAwQEAAAAAAAAAAAAAAAAAAAABAIDAAABAwQCAAAAAAAAAAAAAAAAAAAAAAMDAAMDAAACAAAAAAAAAAAAAAAAAAAAAAIDAAMDAwAAAAAAAAACAAADAgAAAAAAAAAAAAADAwAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  sandstoneStone: {
    name: "sandstoneStone", sheet: DESERT_SHEETS.desertLoose, stuff: "stone", moss: 0.5, grain: 0.2, mesh: new URL("./assets/sandstoneStone.mesh", import.meta.url).href,
    size: 0.70523, bounds: { radius: 0.673, top: 0.706, under: 0.127, foot: 0.582 },
    levels: [{ vertices: 2968, corners: 14997, off: 0.00052 }, { vertices: 1127, corners: 5100, off: 0.00129 }, { vertices: 385, corners: 1500, off: 0.00464 }, { vertices: 134, corners: 420, off: 0.01198 }],
    top: { half: 0.6387, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFRYXGBgTCgUAAAAAAAAAAAAAAAAAAAAPFBUWFxghIiIiGhMGAwIAAAAAAAAAAAsSExQVFhchIiMjIyAZEw0GAQAAAAAACRAREhMUFR4gISIjIyMeFxAKBAAAAAAADg8QERITFB4fICEiIyMhGRIMBgAAAAAMDQ4PEBESEx0eHyAhISIhGhUNBwAAAAALDA0ODw8QGhsdHR4fICEhGxUOCAIAAAAKCwsMDQ4PGRobHB0eHyAgGxUPCQMAAAAJCQoLDA0WGBkaGxwdHh8eGRQOCgQAAAAHCAkKCwwWFxgZGhscHR0cGBMOCgUAAAAABwcJCgsVFhcYGRobGxwaFREMCQQAAAAABgcICRITFRUWFxgZGRkXEg4KBgIAAAAAAAYGBxESExQVFhcXFhYSDgsHAwAAAAAAAAAFBhAREhMUFRYWFRIOCgcDAAAAAAAAAAAAAAAADhESExMTEQ0KBQIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  basaltColumnFallen: {
    name: "basaltColumnFallen", sheet: DESERT_SHEETS.lavaFallen, stuff: "stone", moss: 1, grain: 0.28, mesh: new URL("./assets/basaltColumnFallen.mesh", import.meta.url).href,
    size: 1.44195, bounds: { radius: 1.446, top: 0.441, under: 0.115, foot: 1.212 },
    levels: [{ vertices: 5584, corners: 23997, off: 0.00098 }, { vertices: 2136, corners: 7797, off: 0.00221 }, { vertices: 794, corners: 2400, off: 0.00569 }, { vertices: 386, corners: 900, off: 0.01182 }],
    top: { half: 1.442, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4QAAAAAAAAAAAAAAAAAAAAAAAAAAAADREUEwAAAAAAAAAAAAAAAAAAAAAAAAAMEBQUEQ4AAAAAAAAAAAAAAAAAAAAAAAsPExMSDwAAAAAAAAAAAAAAAAAAAAAAAAASFBMQAAAAAAAAAAAAAAAAAAAAAAAACQ4TExAAAAAAAAAAAAAAAAAAAAAAAAAADBEUEg8AAAAADA4AAAAAAAAAAAAAAAAADhQTEQwSExIUFRUVAAAAAAAAAAAACw8SFBQSFBQVFRYWFhYWAAAAAAAAAAAMFBQVFRYVFRYWFhYWFhYVAA4RExQRExUVFRUWFRUVFhUUExITERAPABQVFRYVFRUWFRQTEhETEhEQDw4MCwkIAAAVFhYVFhYWFQ8PDg0MDg0MAAAAAAAAAAATExIRExIQDwAAAAAAABEQDQgAAAAAAAAODQ0MDQwKCQAAAAAADRETFQ8AAAAAAAAAAAAAAAAAAAAAAAAADA8SFBIGAAAAAAAAAAAAAAAAAAAAAAAACw4QEgQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  lavaCinders: {
    name: "lavaCinders", sheet: DESERT_SHEETS.lavaFallen, stuff: "stone", moss: 1, grain: 0.4, mesh: new URL("./assets/lavaCinders.mesh", import.meta.url).href,
    size: 0.71073, bounds: { radius: 0.881, top: 0.088, under: 0.017, foot: 0.493 },
    levels: [{ vertices: 3518, corners: 15000, off: 0.00196 }, { vertices: 1592, corners: 5397, off: 0.00396 }, { vertices: 748, corners: 1800, off: 0.01292 }, { vertices: 429, corners: 777, off: 0.02771 }],
    top: { half: 0.7107, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADBAEAAAAAAAAAAAAAAAAAAAAAAAAAAAADAwIAAAACAAAAAAAAAAAAAAAAAAAAAAACBAAAAQECAgAAAAAAAAAAAAAAAAAAAAAABAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwMDAwAAAAAAAAAAAQIAAAICAAAAAAAAAAAABAQDAQEAAAAAAAAAAAEAAAAAAAAAAAAAAwMDAwIAAQACAAAAAgIAAAABAAAAAAAAAAADAgADAwECAgAAAAACAAAAAAAAAAAAAAACAwACAgIAAgMEAAAAAAAAAAAAAAAAAAACAAIAAAIAAgMDAAAAAAAAAAAAAAAAAAAAAAAAAAABAwEDAgICAAAAAAAAAAAAAAAAAAAAAgAAAgMCAgAAAAAAAAAAAAAAAAEAAQEAAQACAAABAAAAAAAAAAAAAAAAAAMDAAAAAQMDAgAAAAAAAAAAAAAAAAAAAAQEAAMDAAMAAgAAAAAAAAAAAAAAAAAAAAABAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  obsidianChunk: {
    name: "obsidianChunk", sheet: DESERT_SHEETS.lavaFallen, stuff: "stone", moss: 1, grain: 0, shine: 0.9, mesh: new URL("./assets/obsidianChunk.mesh", import.meta.url).href,
    size: 0.35029, bounds: { radius: 0.337, top: 0.35, under: 0.048, foot: 0.246 },
    levels: [{ vertices: 2032, corners: 8997, off: 0.00024 }, { vertices: 767, corners: 2997, off: 0.00074 }, { vertices: 282, corners: 900, off: 0.00279 }, { vertices: 98, corners: 270, off: 0.00874 }],
    top: { half: 0.2992, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcHBwYGBQUAAAAAAAAAAAAAAAAAAAYHCAkJCQgHBwcGAAAAAAAAAAAAAAAABgcICgwLCwoKCQkIAAAAAAAAAAAEBQYGCAkKDA4ODQwMCwsKAAAAAAAAAAQGBgcICQsMDhEREBAPDg0LAAAAAAAAAAQHCAkKCw0PEREREREREA4MAAAAAAAAAAEJCgsNDhARERERERERERANAAAAAAAAAAUMDQ4QEBEREREREREREREPAAAAAAAAAA0PDw8PEBAQEBAREREREREPAAAAAAAADQ4ODg8PDw8QEBAQEBAQEBAFAAAAAAAADg4ODg4ODg8PEBAQEBAQEBAEAAAAAAANDQ0NDQ0ODg4PDw8PDxAQEBAEAAAAAAANDQ0NDQ0NDQ4ODw8PDw8PDw8EAAAAAAAMDAwMDA0NDQ0ODg8PDw8PDw8AAAAAAAAMDAwMDAwMDQ0NDg4ODg4PDw8AAAAAAAAMDAwMDAwMDA0NDg4ODg4ODg4AAAAAAAwMDAsLDAwMDA0NDQ4ODg4ODg4OAAAAAAwMCwsLCwwMDAwNDQ0NDQ0NDg4OAAAAAAsLCwsLCwsMDAwNDQ0NDQ0NDQ0NAAAAAAgJCgsLCwsLDAwMDAwMDA0NDQ0NAAAAAAAAAAAGBwkKCwsMDAsLCwsMDAAAAAAAAAAAAAAAAAAFBwoLCgoKCgAAAAAAAAAAAAAAAAAAAAAAAAUHCQkJAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  sandstoneHoodoo: {
    name: "sandstoneHoodoo", sheet: DESERT_SHEETS.desertHoodoo, stuff: "stone", moss: 0.5, grain: 0.2, mesh: new URL("./assets/sandstoneHoodoo.mesh", import.meta.url).href,
    size: 3.67152, bounds: { radius: 1.448, top: 3.673, under: 0.345, foot: 1.094 },
    levels: [{ vertices: 7529, corners: 38997, off: 0.00247 }, { vertices: 2561, corners: 11997, off: 0.0064 }, { vertices: 744, corners: 3000, off: 0.01598 }, { vertices: 240, corners: 720, off: 0.03647 }],
    top: { half: 1.3601, cells: 24, step: 0.02, values: "AAAAAAAAqKqqlgAAAAAAAAAAAAAAAAAAAAAAAKiqqqurrKysrK2tpwAAAAAAAAAAAAAAnLCxsbKrrKytra2urq6sAAAAAAAAAAAAsLKzs7O0tLS0r66urq+vAAAAAAAAAACssrOzs7S0tLW1tbSur6+vAAAAAAAAAKmys7OztLS0tbW1travr7CuAwEAAAAAAKmys7O0tLW1tba2tra1r7CmCAMAAAAAAKmxs7S0tbW1tra2t7e3sLCiCgUAAAAAAKars7S0tbW2tra3t7ezsLBQDAYBAAAAAACrrKytrrC2tre3t7ewsbBPDQgEAAAAAACqrK2trq6vr7e3t7CxsbAyEAsFAAAAAAAAra2urq+vr6+wsrCxsagxEAwGAAAAAAAJqq2urq+vr7CwsLGxsaEaEAwFAAAAAAAKFaysrKypqKarr7CxsZkSDgcCAAAAAAAGCg4WHCcqLC8wMC8iGBMOCgQAAAAAAAAAAAMIDxIRERIZFBMQDg0LBwAAAAAAAAAAAAAABgkICAkKCwoGAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
} as const satisfies Record<string, ScannedAsset>;
export type ScannedDesertName = keyof typeof SCANNED_DESERT;
