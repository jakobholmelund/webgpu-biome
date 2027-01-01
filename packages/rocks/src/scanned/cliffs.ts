// Written by tools/scanned/catalogue.mjs from the bake: do not edit.
import type { ScannedAsset, ScannedSheet } from "./types.ts";

/** The picture sets, each shared by one or more things. */
export const CLIFFS_SHEETS = {
  cliffGranite: { name: "cliffGranite", colour: new URL("./assets/cliffGranite.colour.avif", import.meta.url).href, normal: new URL("./assets/cliffGranite.normal.avif", import.meta.url).href, more: new URL("./assets/cliffGranite.more.avif", import.meta.url).href },
  cliffLimestone: { name: "cliffLimestone", colour: new URL("./assets/cliffLimestone.colour.avif", import.meta.url).href, normal: new URL("./assets/cliffLimestone.normal.avif", import.meta.url).href, more: new URL("./assets/cliffLimestone.more.avif", import.meta.url).href },
  cliffSandstone: { name: "cliffSandstone", colour: new URL("./assets/cliffSandstone.colour.avif", import.meta.url).href, normal: new URL("./assets/cliffSandstone.normal.avif", import.meta.url).href, more: new URL("./assets/cliffSandstone.more.avif", import.meta.url).href },
  heroArch: { name: "heroArch", colour: new URL("./assets/heroArch.colour.avif", import.meta.url).href, normal: new URL("./assets/heroArch.normal.avif", import.meta.url).href, more: new URL("./assets/heroArch.more.avif", import.meta.url).href },
  heroStack: { name: "heroStack", colour: new URL("./assets/heroStack.colour.avif", import.meta.url).href, normal: new URL("./assets/heroStack.normal.avif", import.meta.url).href, more: new URL("./assets/heroStack.more.avif", import.meta.url).href },
  heroCave: { name: "heroCave", colour: new URL("./assets/heroCave.colour.avif", import.meta.url).href, normal: new URL("./assets/heroCave.normal.avif", import.meta.url).href, more: new URL("./assets/heroCave.more.avif", import.meta.url).href },
  heroPinnacle: { name: "heroPinnacle", colour: new URL("./assets/heroPinnacle.colour.avif", import.meta.url).href, normal: new URL("./assets/heroPinnacle.normal.avif", import.meta.url).href, more: new URL("./assets/heroPinnacle.more.avif", import.meta.url).href },
  heroBoulders: { name: "heroBoulders", colour: new URL("./assets/heroBoulders.colour.avif", import.meta.url).href, normal: new URL("./assets/heroBoulders.normal.avif", import.meta.url).href, more: new URL("./assets/heroBoulders.more.avif", import.meta.url).href },
  woodRootPlate: { name: "woodRootPlate", colour: new URL("./assets/woodRootPlate.colour.avif", import.meta.url).href, normal: new URL("./assets/woodRootPlate.normal.avif", import.meta.url).href, more: new URL("./assets/woodRootPlate.more.avif", import.meta.url).href },
  woodHollow: { name: "woodHollow", colour: new URL("./assets/woodHollow.colour.avif", import.meta.url).href, normal: new URL("./assets/woodHollow.normal.avif", import.meta.url).href, more: new URL("./assets/woodHollow.more.avif", import.meta.url).href },
  woodDrift: { name: "woodDrift", colour: new URL("./assets/woodDrift.colour.avif", import.meta.url).href, normal: new URL("./assets/woodDrift.normal.avif", import.meta.url).href, more: new URL("./assets/woodDrift.more.avif", import.meta.url).href },
} as const satisfies Record<string, ScannedSheet>;

/** Modular cliff faces, hero formations, and woodland dead wood. */
export const SCANNED_CLIFFS = {
  graniteCliffWall: {
    name: "graniteCliffWall", sheet: CLIFFS_SHEETS.cliffGranite, stuff: "stone", moss: 0.65, grain: 0.95, mesh: new URL("./assets/graniteCliffWall.mesh", import.meta.url).href,
    size: 6.0878, bounds: { radius: 5.306, top: 6.104, under: 0.837, foot: 4.768 },
    levels: [{ vertices: 7709, corners: 42000, off: 0.01796 }, { vertices: 2693, corners: 13500, off: 0.03339 }, { vertices: 798, corners: 3600, off: 0.09831 }, { vertices: 211, corners: 900, off: 0.29227 }],
    top: { half: 4.681, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABugoZyTCACuAAAAAAAAAYi6t5+ZAAAAAKulxMnT0NDLtJmSnqOko7fExOftyLsAAKzV1tvf3dzcyMT/4+3//////////8AAAKT//////////////////////////70AAJ///////////////////////////7IAAJ7//////////////////////////6oAAKn/////////////////////////w6UJAKz/////////////////////////w6cAB5H/////////////////////////2aOGESn/////////////////////////2J2BB57b2NXNztnT097p7vjLwf//////zp8CCLCyvbutpqihl56fpqyuuK25w8SwqJ0AAAYAAJIGBQIHBgALEQAAAAAABgkMAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  graniteCliffCorner: {
    name: "graniteCliffCorner", sheet: CLIFFS_SHEETS.cliffGranite, stuff: "stone", moss: 0.65, grain: 0.95, mesh: new URL("./assets/graniteCliffCorner.mesh", import.meta.url).href,
    size: 6.16628, bounds: { radius: 5.232, top: 6.168, under: 0.835, foot: 4.537 },
    levels: [{ vertices: 7690, corners: 42000, off: 0.01843 }, { vertices: 2652, corners: 13500, off: 0.03426 }, { vertices: 772, corners: 3600, off: 0.10228 }, { vertices: 178, corners: 900, off: 0.6822 }],
    top: { half: 3.8085, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAEDmaqZpaoCBQURFBMLAAAAAAAAAAAAAAjIxLe/wLmznJuooqMPAwAAAAAAAAAABXjCz9DP0tTLw77E0awTBQQGCxUEAAAAELO81+Tp5uXn6ujizquTk5qbkX0EAAAAEbPL3v/////m6efiw7GhosTCwIAHAAAAF7DI////////////////////wYYIAAAAGrH/////////////////////0Lh+AAAAGanN////////////////////5ryDAAAAE5/Q////////////////9f//+NKLiXoAB5C+////////////////9v//+dTLzIoAAI7B////////////////////+O3l0BcAAKHB////////////////////6OPctx4CB6rH////////////////////5eLguRYADanN////////////////////5uPjuRIAFaTL////////////////////4eHgxQ4AGZqd////////////////////3t7byQoAB5Gg////////////////////4+XhxAAAAIuv////////////////////4uTjygAAeYK2////////////////////4uHgzwAAf4W+/////////f//////////3uDirgAAAJ66/////97Vzcu+1NPW1MzJwrG1swYAAJygpKafs4+lqZ6ssKu+vKmrpZcVIAoAAImVkowREQMHBQWalwAAAAsRDgAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  limestoneCliffWall: {
    name: "limestoneCliffWall", sheet: CLIFFS_SHEETS.cliffLimestone, stuff: "stone", moss: 0.45, grain: 0.55, mesh: new URL("./assets/limestoneCliffWall.mesh", import.meta.url).href,
    size: 6.04249, bounds: { radius: 5.283, top: 6.046, under: 0.846, foot: 4.656 },
    levels: [{ vertices: 7849, corners: 42000, off: 0.01491 }, { vertices: 2781, corners: 13500, off: 0.02519 }, { vertices: 865, corners: 3600, off: 0.07127 }, { vertices: 275, corners: 900, off: 0.17125 }],
    top: { half: 4.6607, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFzFzMrKx8bEWEJRWmJiXVtcXFxbVk8AYMrT1tb/0tDSysnJyMnIxcjGxsfHxsQ4ZMv//////////////////////////8pAZsz//////////////////////////8cAZsf//////////////////////////8JMZcv//////////////////////////8ZNW8r//////////////////////////8hPAMf//////////////////////////8QAAL///////////////////////////8NaALv//////////////////////////8RbALz//////////////////////////8RcAGvT1NHQzP/////////Jx8fGw8PAwMBZAENcWVIAAQEBAQEASk1QWVpVU1dYWVoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  limestoneCliffCorner: {
    name: "limestoneCliffCorner", sheet: CLIFFS_SHEETS.cliffLimestone, stuff: "stone", moss: 0.45, grain: 0.55, mesh: new URL("./assets/limestoneCliffCorner.mesh", import.meta.url).href,
    size: 6.00707, bounds: { radius: 5.331, top: 6.017, under: 0.842, foot: 4.44 },
    levels: [{ vertices: 7890, corners: 42000, off: 0.01593 }, { vertices: 2828, corners: 13500, off: 0.02731 }, { vertices: 867, corners: 3600, off: 0.07827 }, { vertices: 264, corners: 900, off: 0.22516 }],
    top: { half: 3.8075, cells: 24, step: 0.02, values: "AAAAAAAAAAAASksAAAAAAAAAAAAAAAAAAE5YWVdaWlitrFpcWVxbAAAAAAAAAAAAAFa/wbq/wMLFx8fGxMVhRQAAAAAAAAAAAFa/zMnJy87Q0c/OzcilU1JUVQAAAAAAVLrD0ujo4efo6Ojjzcetva3//18AAAAAXcT//////////////////////19EAAAAX8b//////////////////////11FAAAAX8j//////////////////////8JTAAAAXsr//////////////////////8NVAAAAXcv///////////////////////9YUwAAXsv////////////////////////Fx0wAW8v////////////////////////Ky1MAXsv////////////////////////Py1MAYcr////////////////////////OxlQAt8r////////////////////////LxlQAuMj////////////////////////QxlcAZ8n////////////////////////TxVkAZcr////////////////////////Px7kAZMr//////////////////////+DQybwAYP///////////////////////93YycEAVM7//////////////////////87RybwACM3//////////////////////8jExbMAB8rMzs7My8vKycvMwLzIyMvBvbhlZVwAAl5fXlxcXVxZWVlWT15fWVZbYmAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  sandstoneCliffWall: {
    name: "sandstoneCliffWall", sheet: CLIFFS_SHEETS.cliffSandstone, stuff: "stone", moss: 0.15, grain: 0.35, mesh: new URL("./assets/sandstoneCliffWall.mesh", import.meta.url).href,
    size: 5.96457, bounds: { radius: 5.252, top: 5.975, under: 0.849, foot: 4.641 },
    levels: [{ vertices: 7518, corners: 42000, off: 0.01097 }, { vertices: 2577, corners: 13500, off: 0.01713 }, { vertices: 763, corners: 3600, off: 0.04183 }, { vertices: 223, corners: 900, off: 0.09551 }],
    top: { half: 4.6562, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUPFxUUFA8ICAAAAAAAAAAAAAAAAAAAABLc3uLi4+bp6ufe2kjI3d/b3dfWy1cAABf3+fr7/f///////fb09PX29/Lt5l8ABhr7////////////////////////6l4ACYP/////////////////////////6cgAB+f//////////////////////////8gABuf//////////////////////////8oAben//////////////////////////8QAben//////////////////////////8cAbOv8/////////////////////////80AD+v7+v//////+fPx7+7v7f///////9EADebm3ubn6Ofg29jU29zd29jQz9LT0s4AAHNzdG9rY1tYAAAAWWNlXlpUV1pYUQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  sandstoneCliffCorner: {
    name: "sandstoneCliffCorner", sheet: CLIFFS_SHEETS.cliffSandstone, stuff: "stone", moss: 0.15, grain: 0.35, mesh: new URL("./assets/sandstoneCliffCorner.mesh", import.meta.url).href,
    size: 5.71612, bounds: { radius: 5.347, top: 5.716, under: 0.845, foot: 4.55 },
    levels: [{ vertices: 7679, corners: 42000, off: 0.01162 }, { vertices: 2682, corners: 13500, off: 0.01844 }, { vertices: 824, corners: 3600, off: 0.04111 }, { vertices: 257, corners: 900, off: 0.10534 }],
    top: { half: 3.8184, cells: 24, step: 0.02, values: "AAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAQLCwkFCwwPEA8LCgsJAAAAAAAAAAAAAAgWZWZn1NRoZ9DQ0FwVAAAAAAAAAAAAAAkf4/Hv7u7p6Ofo6eQWAAAAAAAAAAAAAxJp7vj49/b18/Hx8eNbExASGBkAAAAABh/0+vv6+Pj29PHy8uXh4t/f28gBAAAABhn4////////+vb3+PXy/////8gBAAAACRb3/////////////////////8gCAAAABtX4////////////////////4MkAAAAAA9r4/////////////////////8W8vAAAAdv2////////////////////29fYzgAAUdnt////////////////////5uXi0UUAadHq////////////////////5+bhz0kAacro+v//////////////////6ejhz0kAa8zn+v//////////////////6efi0U0Ab9Pn+v//////////////////5+fgzk8Acn7p+///////////////////6OngylIAdIDo////////////////////6ergx1EAb3/o////////////////////7evkyEYAb33s////////////////////7uvmykQAanvu//////739fr8////////7evnzlEAZnnv+PTy7Ovp5+fp6uvr7e3s6NjRzFIAZnV4fH19fHp4dnByz8/T0nFtcGdgXlMAEWhsbmRjZWZmYVpWVl5eXFtZXF1XUUkA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  rockArch: {
    name: "rockArch", sheet: CLIFFS_SHEETS.heroArch, stuff: "stone", moss: 0.35, grain: 0.4, mesh: new URL("./assets/rockArch.mesh", import.meta.url).href,
    size: 5.46423, bounds: { radius: 4.765, top: 5.466, under: 0.703, foot: 4.384 },
    levels: [{ vertices: 7858, corners: 42000, off: 0.00864 }, { vertices: 2790, corners: 13500, off: 0.01458 }, { vertices: 871, corners: 3600, off: 0.04029 }, { vertices: 273, corners: 900, off: 0.13177 }],
    top: { half: 4.7505, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGYsjKx8CoAAAAAAAAtLa3skdBKgAAAApmyNrd3djW09T09cjIycnJw7qtTTEABRi+z93i4Nzi5/7////54+Dl5tG4m0cpByXJ1uDi4uPm7//////+9e7s6Nu7n0crBBvL2eLj4+Xn7//////9+vbt5du+n0QqABrC1dvd3Nrj4v/////69fLo4tC5nz4AAA1ixtLU0s/QysnDAMbGyNXW0cCrRisAAAANaMPIv7kAAAAAAAAAALK1taM+GQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  seaStack: {
    name: "seaStack", sheet: CLIFFS_SHEETS.heroStack, stuff: "stone", moss: 0.35, grain: 0.6, mesh: new URL("./assets/seaStack.mesh", import.meta.url).href,
    size: 8.70683, bounds: { radius: 2.085, top: 8.706, under: 0.804, foot: 1.889 },
    levels: [{ vertices: 7707, corners: 42000, off: 0.00819 }, { vertices: 2671, corners: 13500, off: 0.01386 }, { vertices: 809, corners: 3600, off: 0.03693 }, { vertices: 223, corners: 900, off: 0.14035 }],
    top: { half: 1.9573, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABggAAAAAAAAAAAAAAAAAAAAAAAIF1NEMDA4GAAAAAAAAAAAAAAAAAADY6Orq6Nzi1RQUAwAAAAAAAAAAAADS2Ozv8vf26+Pw7NwcGQsAAAAAAAAAAADd9P////////////biJhUJAAAAAAAAAA74////////////////5XUQBwAAAAkME////////////////////9R2DwYAAA0VIf////////////////////+KbwUAABEe////////////////////////ghQAABFy////////////////////////iFYAAG///////////////////////////2gFAHL//////////////////////////34FAA//////////////////////////h30FAA1l//////////////////////+Tg3kBAAoWvdP///////////////////+HfnYAAAgTHsj//////////////////8Z5dgIAAAAOGB3F2f/////////////k0bReDgQAAAAAARENEN78///////59ejZExANCQAAAAAAAAIIDdLg9/jh4eL68uPUCQYDAAAAAAAAAAABBArV5OHg4ODg2wwHAQAAAAAAAAAAAAAAAAIEBgcHAAgJBwUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  caveMouth: {
    name: "caveMouth", sheet: CLIFFS_SHEETS.heroCave, stuff: "stone", moss: 0.65, grain: 0.9, mesh: new URL("./assets/caveMouth.mesh", import.meta.url).href,
    size: 5.03725, bounds: { radius: 4.626, top: 5.041, under: 0.694, foot: 4.006 },
    levels: [{ vertices: 7712, corners: 42000, off: 0.01191 }, { vertices: 2710, corners: 13500, off: 0.01828 }, { vertices: 848, corners: 3600, off: 0.04834 }, { vertices: 271, corners: 900, off: 0.11666 }],
    top: { half: 3.7738, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1c/g5Onn5AAAAAAAAAAAAAAAANvo6+rr7O3t8fLx8e/s6uvt7u3w8O0AXuXu8fDx9PPx8vPx8fDw7/Dw8vLy9PIAf+f29vT29fTy8fP19fX18vLz9PX29vHbfOj09vb29fHx8PL5+vj48/P19/f49/KO4+rw9Pbz8PDv7fb6+vb19PT29/j49/KN5ezw9PXw8PHw9Pb69PT09vj29vf29O+M4evw9PPw8PDy9ff49/T0+fr49vj38+qE1+Xr8vHx8PLy8vP19Pf3+/v59vj49e13auXq6/Hx8Ozt7vDz9PT1+/v69vb49fBs3Ofq6eXm5unq6uru8fLz9/n39PT09fBv4Onq6Ofm5ujr6+rt8fLz9vP09vT29/N45Ovt6uvo5uru7+zw8vP2+Pj29/b29/OAcOzv8O/r5ubr7O/y8vP29vb28vP19vKC2enu8PHs5+br8PPz8/P09PT08/Hy8vB/2+vv8fHs6O3y8vPy8/Pz8vLy8e/w7ux50+7z8+/r6/Hy8PHx8fHx8PDv8O/v7elzffD09O/t6+zx7+no6+7v7u3r6vDv7utzAOvv7uzp6Obp5uDZ3+fo5+fm5+/u7eYAAAAEBAPd4AAAAAAAAAAAAABvb+PjAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  rockPinnacle: {
    name: "rockPinnacle", sheet: CLIFFS_SHEETS.heroPinnacle, stuff: "stone", moss: 0.45, grain: 0.95, mesh: new URL("./assets/rockPinnacle.mesh", import.meta.url).href,
    size: 7.14552, bounds: { radius: 2.265, top: 7.154, under: 0.692, foot: 2.017 },
    levels: [{ vertices: 7392, corners: 39000, off: 0.00931 }, { vertices: 2657, corners: 12600, off: 0.01803 }, { vertices: 826, corners: 3300, off: 0.04911 }, { vertices: 260, corners: 840, off: 0.10808 }],
    top: { half: 2.0524, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEBEnIhwAAAAAAAAAAAAAAAAAAAAAGxobRD9CV1UAAAAAAAAAAAAAAAAAAAAAayE5QWaelFw6AAAAAAAAAAAAAGtyhIWPmJ+hpqippHtWAAAAAAAAAAAAZZqnqqimpaanvMvOxptiAAAAAAAAAAAAH6Kmqamopqax0+fm16NiAAAAAAAAAAAAF6Glpqalpq/T6Pn//8aHAAAAAAAAAAAAAKGmp6amqLLi+f///92Mcm8sEgAAAAAAk5imp6enp6vr///////CrKeLiYNyKSYAlZSlpqSnqK7o/////////93EloZ7dysAkZWjpa6opqzD//////////7OvoOCgCwIY5iirq6sp6ni///////////OvYyGf0YOZ6Kmrq2tq7L2/////////+/oj4hvRjwAUqKlra2uq977///////67tqHe29COQAAAAAAFFxvtN/4///x6ejt1oFsaT8hBQAAAAAALF1tu8b2+N+ll9DNhmNDQhEAAAAAAAAALFtnnsXLyqGUVlZWTTw2LgAAAAAAAAALO1pdcZSQkFM5Mzc3NjQAAAAAAAAAAAAIME5YW2dhQDcwAwACEgAAAAAAAAAAAAAADi82OTIuJwwBAAAAAAAAAAAAAAAAAAAADAwOEhILAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  riverBoulder: {
    name: "riverBoulder", sheet: CLIFFS_SHEETS.heroBoulders, stuff: "stone", moss: 0.55, grain: 0.45, mesh: new URL("./assets/riverBoulder.mesh", import.meta.url).href,
    size: 1.38676, bounds: { radius: 1.392, top: 0.928, under: 0.328, foot: 1.229 },
    levels: [{ vertices: 4336, corners: 24000, off: 0.0025 }, { vertices: 1511, corners: 7800, off: 0.00355 }, { vertices: 501, corners: 2250, off: 0.00647 }, { vertices: 160, corners: 540, off: 0.01964 }],
    top: { half: 1.3855, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABkZGBUAFBYAAAAAAAAAAAAAAAAAABIbICIjJSYmJiYlIyEdFgAAAAAAAAAAFR0hJScnKSoqKiopKScmJCEdAAAAAAAQHSElJygpKisrKyoqKSgoJiQhGQAAAAAbICQnKCgpKioqKioqKSkoJiQhHREAABUfIiUnJygoKCkpKSkpKCgnJSQjHxgAABohJCYoKSkpKSkpKSkpKSgnJiUjIRsMAB4jJigqKysrKioqKioqKSgoJyYlJB8TGiImKCorLS0sLCsrLCwrKikpKCgnJSIVHiQoKiwtLi4uLS0tLS0sLCsqKiopJiMVHyYpKy0uLi4uLi4uLi0tLSwsKyopJyMAHiYpKy0tLi4uLi0uLS0tLi0sKyopJiAAAB8mKSssLS0tLS0tLS0tLS0sKyknIwAAAAAdJCcpKisrKywsKysrLCwrKScjHAAAAAAAFx0jJigpKikpKCgpKSkoJiIdAAAAAAAAABUcISMmJiYmJSUmJiYkIRwAAAAAAAAAAAAVHB8gISEhICEiIR8cFQAAAAAAAAAAAAAAABcZGhkZGhoaGQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  moraineHeap: {
    name: "moraineHeap", sheet: CLIFFS_SHEETS.heroBoulders, stuff: "stone", moss: 0.5, grain: 0.9, mesh: new URL("./assets/moraineHeap.mesh", import.meta.url).href,
    size: 2.24296, bounds: { radius: 2.377, top: 1.602, under: 0.29, foot: 2.143 },
    levels: [{ vertices: 6348, corners: 33000, off: 0.00843 }, { vertices: 2358, corners: 10794, off: 0.01582 }, { vertices: 782, corners: 3000, off: 0.04517 }, { vertices: 219, corners: 720, off: 0.15341 }],
    top: { half: 2.243, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKCgAAAQMCAAAAAAAAAAAAAAAAAAANDg0PDQgCBhQHBQAAABUXAAAAAAAAAAoOEAwMDhYXFxgYDRMRFRkZAAAAAAAABgsQDA0MFRgZGhkZGBYVFRkYAAAAAAAHCxMTEUNEQUA/Pzw8PS4XFRkZAAAAAAAJDxwSFEBCQUFAPz5BQDYoMC8kBAAAACAiIiMiIDtBQEFAQEBBQDAyNDQuAwAAACEhISEgIDpAQURFQUJCQjY0NTYzAwAAACEiLzo3Nj9BS0tNSkpLST05Nzg0EwAAACAiMjk7OjxES01LSkpLST45Nzk4CgAAEiEkNDk4OT1DS0pKS0xKRzo3Nzk5GwoAEhQmNzk6OTpHSk5MT05MRzg2NjUfIQ0AERMSNDk6Ozk3SUtNT09NOjc3NzU2IwsAEhQRODw7PDs5R0pMTUxJOTY3NjY0IwQAFBQSPD08Ozs6Ojo6Oi0vLSspMDYyIQ4AEwcSMjo7OTk7Ozk5ODUrKyspHyEgIR4AAAAACxQ8Ojg6Ojc4NikqKywqHx8fJB4AAAAABg4PEhUqKysrKissKywmEQoAAAAAAAAAAAcKEhQbJiopKiksKSkPCgAAAAAAAAAAAAAGCQ4SEQwRFxcTEAAAAAAAAAAAAAAAAAAAAAYOCw0NDA4IBAAAAAAAAAAAAAAAAAAAAAAAAAMGCgQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  mossyBoulderGroup: {
    name: "mossyBoulderGroup", sheet: CLIFFS_SHEETS.heroBoulders, stuff: "stone", moss: 1.25, grain: 0.95, mesh: new URL("./assets/mossyBoulderGroup.mesh", import.meta.url).href,
    size: 2.20186, bounds: { radius: 2.252, top: 1.717, under: 0.36, foot: 2.047 },
    levels: [{ vertices: 6743, corners: 36000, off: 0.00629 }, { vertices: 2357, corners: 11400, off: 0.0114 }, { vertices: 779, corners: 3150, off: 0.0274 }, { vertices: 243, corners: 750, off: 0.06879 }],
    top: { half: 2.197, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAouLyouLgkEAgAAAAAAAAAAAAAAAAAAADI2NTQzMzExKwAAAAAAAAAAAAAAAAAAAzU4NjY0NDUwLgAAAAAAAAAAAAAAAAAAAjQ5NjY1NTUxLAwAAAoAAAAAAAAAAAAAAzE4NzY2NjIxMj09PD4+OAAAAAAVLC0QCkZGSEdLQkFAQENCQkJBPQAAAEhLUE9PT09RUVBUUklDREVGQkBBPRMAOElMT09QUFBSUlFTUkxHQkVGQz5APQ8AOUlLT1FSUVBRUFFQTEtFQUREQz87PRkANkhOU1NSUVBOTEtJS0o+QUFCQj88OyEAIEZQVFNSUU1MSklNTUo/P0JCQj48OjQAAEVOU1NSVFVKSEtNS0k+QkRFQ0A9OzIAAElPT1BRU1VSTU5PTUlBQERGRkZAPS0AAENNUE1MT1NQTE1NTUs/PUBGREVAPAIAAEROT05MSUhJS09PT0w8MzY5Oi43NgAAADhLT01KRkdJTU9PUU0sLisoAAAAAAAAAAAAPz9CQURFSk1GSjEtLi8nAAAAAAAAAAAAAAAAAAAuMTEzMzAtLSwbAAAAAAAAAAAAAAAAAAAtLy8vMC0sLS0AAAAAAAAAAAAAAAAAAAAlJyglCCUgKgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  rootPlate: {
    name: "rootPlate", sheet: CLIFFS_SHEETS.woodRootPlate, stuff: "wood", moss: 0.9, grain: 0.45, mesh: new URL("./assets/rootPlate.mesh", import.meta.url).href,
    size: 2.61573, bounds: { radius: 2.067, top: 2.618, under: 0.151, foot: 0.826 },
    levels: [{ vertices: 6722, corners: 36000, off: 0.00497 }, { vertices: 2337, corners: 11400, off: 0.0094 }, { vertices: 740, corners: 3000, off: 0.02148 }, { vertices: 251, corners: 750, off: 0.0534 }],
    top: { half: 2.051, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAREYeHwUIAAAAAAAAcXYAAAAAAAAAAAA2NnJtRywtTlhZfFdOcgAAWABISQAAAAAANjpUaGRycG1tbm5tbGxdTUlKSwAAAAAAAFtkcHN1dnZ6enh0dHJwb1UAAAAAAAAAOWRrb3V3e31+fXt6enZwb1lMAAAAAAAAU2VpbHJ3e358e3p7d3FqZ1hLAAAAAAAAAEZWZ3BxbnZ3d3V1bWdjUUMAAAAAAAAAAAAASVVhX2JiZmNZTAAAAAAAAAAAAAAAAAAAAAAAAEBGRkY9AAAAAAAAAAAAAAAAAAAAAAAAADpAQkE3AAAAAAAAAAAAAAAAAAAAAAAAADY/Pz85AAAAAAAAAAAAAAAAAAAAAAAAADI+QD85AAAAAAAAAAAAAAAAAAAAAAAAADE8PT02AAAAAAAAAAAAAAAAAAAAAAAAAAA5Ozs1AAAAAAAAAAAAAAAAAAAAAAAAAAA0Nzg1AAAAAAAAAAAAAAAAAAAAAAAAAAAtMjQrAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  hollowLog: {
    name: "hollowLog", sheet: CLIFFS_SHEETS.woodHollow, stuff: "wood", moss: 0.95, grain: 0.45, mesh: new URL("./assets/hollowLog.mesh", import.meta.url).href,
    size: 2.15069, bounds: { radius: 2.211, top: 0.889, under: 0.136, foot: 1.983 },
    levels: [{ vertices: 7125, corners: 36000, off: 0.00449 }, { vertices: 2565, corners: 11400, off: 0.00696 }, { vertices: 817, corners: 3000, off: 0.01331 }, { vertices: 273, corners: 750, off: 0.0325 }],
    top: { half: 2.1464, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAArAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAqJwAAAAAAABARERccHSAiIiIiFR4gISImJiMjHRMTEhEREA8mJiUlJCQkJiYmJiUlJSYnJQoICQgIByIkJCMiIyMjJiYmJygpKioqKSgoJyYmIyEgICEhIiIjKCgoKCkpKSkoJSQhICEgIB8eIg0NDg8PJycnJSQjIR8eHR0bAAAAAAAAJQAAAAAAExQUFBUXFwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  driftwood: {
    name: "driftwood", sheet: CLIFFS_SHEETS.woodDrift, stuff: "wood", moss: 0.18, grain: 0.35, mesh: new URL("./assets/driftwood.mesh", import.meta.url).href,
    size: 2.10316, bounds: { radius: 2.108, top: 0.499, under: 0.088, foot: 1.874 },
    levels: [{ vertices: 5834, corners: 30000, off: 0.00182 }, { vertices: 2085, corners: 9600, off: 0.00364 }, { vertices: 687, corners: 2700, off: 0.00744 }, { vertices: 224, corners: 660, off: 0.01665 }],
    top: { half: 2.1032, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAkKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwMCwAAAAAAAAAAAAAAAAAAAAAAAAAADxEREA4LAAAAAAAAAAAAERIREBAQDwAAEBMUFBUWFhUUFBQUExQVFBQSERAPDgAAAA8TFRcYGBcXFxcXFRQTEREPEBEAAAAAABMSABIVFBQVFRYWEwoAAAAAABERAAAAEhMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
  exposedRoots: {
    name: "exposedRoots", sheet: CLIFFS_SHEETS.woodDrift, stuff: "wood", moss: 0.85, grain: 0.45, mesh: new URL("./assets/exposedRoots.mesh", import.meta.url).href,
    size: 1.73632, bounds: { radius: 1.798, top: 0.824, under: 0.248, foot: 1.522 },
    levels: [{ vertices: 7031, corners: 33000, off: 0.00272 }, { vertices: 2650, corners: 10500, off: 0.00518 }, { vertices: 934, corners: 2850, off: 0.01118 }, { vertices: 326, corners: 690, off: 0.03335 }],
    top: { half: 1.7289, cells: 24, step: 0.02, values: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAACQwAAAAAAAADAQAAAAAAAAAAAAAAAAAACw8AAAAAAAQHAAAAAAAAAAAAAAAFAAAADxMOAAAAAAsJAAAAAAAAAAAAAAAJDQ4AEhUTAAAAEA8AAAAAAAAAAAAAAwYLEhQTABYWAAAVFhAAAAAAAAAAAAAAAAAAEhUWFhYXABYXFwAAAAAAAAAAAAAAAAAAAAAWGBokJSAXAAAAAAAAAAAAAAAAAAAAAAAAFyMoKScdGxsbAAAAAAAAAAAAAAAAAAAWGSIoKSgeHBwcFREAAAAAAAAAAAAAExcYGRskJiUXFwATExELAAAAAAAACQ0TFxcYFhsaFhYUAAAAAAAJBgAAAAABAA0SFxYAFxsaABUVEAAAAAAAAAAAAAAACw4QDgAAGx0aAAAUEwAAAAAAAAAAAAAGCgsAAAAAHB0AAAASEQAAAAAAAAAAAAAEAAAAAAAAEhQAAAALDAAAAAAAAAAAAAAAAAAAAAAACg0AAAAGBwAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAwMAAAAAAAAAAAAAAAAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
    credit: "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)",
  },
} as const satisfies Record<string, ScannedAsset>;
export type ScannedCliffsName = keyof typeof SCANNED_CLIFFS;
