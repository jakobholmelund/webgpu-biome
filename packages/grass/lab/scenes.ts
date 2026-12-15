// The lab's gallery: scenes, each the whole of what the lab can be set to
// (the species, what grows on the plot, where the eye is, the light, the
// wind, the mowing, the style), so one press shows what the package does.
// Plain data: a host can read a scene as it reads a preset.
//
// The first eight are a golf course's surfaces, short to tall, one to a scene.

import { GRASSES, MORE_PLANTS, MORE_TURF, type Species, TURF_SPECIES, cloneSpecies } from "../src/index.ts";
import type { PlotLayout } from "./world.ts";

export interface Scene {
  id: string;
  title: string;
  /** One line under the title: what to look at. */
  blurb: string;
  species: Species[];
  /** The species (its row) that fills the plot, or -1 for the mixed plot. */
  plot: number;
  /** How the mixed plot is laid out, if not as a golf course's turf is (`TURF_LAYOUT`). */
  layout?: PlotLayout;
  /** The species the inspector opens on. */
  row: number;
  /** "The plot", or what stands on the bench: "One blade", "One plant", "One tuft", "One clump". */
  show?: string;
  view: { x: number; z: number; eye: number; yaw: number; pitch: number; fov: number };
  /** Sun heading and height (degrees). */
  sun: [number, number];
  /** Wind heading (degrees) and speed (m/s). */
  wind: [number, number];
  /** Mown in stripes: the pass width (m) and its heading (degrees). */
  mow?: [number, number];
  style?: { broad: number; flat: number };
  /** A golf ball in the grass, `ahead` metres in front of the eye: its lie (the share of it, 0..1, standing above the grass), and the share of it the grass before it is kept clear of. */
  ball?: { ahead: number; showing: number; uncover: number };
  turfView?: TurfView;
  look?: Partial<{ clumpSize: number; macro: number; edgeWobble: number; groundShade: number; shadow: number; occlusion: number; stripes: number }>;
}

const turf = (change?: (list: Species[]) => void): Species[] => {
  const list = cloneSpecies(TURF_SPECIES);
  change?.(list);
  return list;
};
const GREEN = 0;
const COLLAR = 1;
const FAIRWAY = 2;
const FIRST_CUT = 3;
const ROUGH = 4;
const DEEP_ROUGH = 5;
const FESCUE = 6;
const MEADOW = 7;
/** Looking across the plot's bands from the green outward, towards the meadow (+x) or the fescue (-x). */
const TO_MEADOW = -Math.PI / 2;
const TO_FESCUE = Math.PI / 2;

// One approach, from the fairway to an oval green. Keep the ball in the same
// place as the camera backs out, including when it crosses another cut.
export const TURF_VIEWS = {
  macro: { label: "10 cm", ahead: 0.1, eye: 0.055, fov: 44 },
  putt: { label: "Putt", ahead: 0.46, eye: 0.13, fov: 36 },
  address: { label: "Address", ahead: 0.72, eye: 1.5, fov: 40 },
  approach: { label: "12 m", ahead: 12, eye: 3.8, fov: 50 },
  flight: { label: "50 m", ahead: 50, eye: 15, fov: 49 },
};
export type TurfView = keyof typeof TURF_VIEWS;
// Fixed inspection points on the positive-x side of the approach. Leave
// the active ball, marks and standard five ball cameras where they are.
const edgeZ = 4;
const rimX = (r: number) => 0.14 * edgeZ + Math.sqrt(r * r - (edgeZ * 0.83) ** 2);
const sideX = 14 + 2 * Math.sin(edgeZ / 9);
export const TURF_INSPECTIONS = {
  graze: { label: "Grazing view", x: rimX(10.5), z: edgeZ, yaw: -0.13, ahead: 5, eye: 0.75, focus: 0.008, fov: 36 },
  // Look down the tangent to the green, with the taller cut on the right.
  "mowing-line": { label: "Along the cut", cuts: [0, 1], x: 10, z: 0, yaw: Math.atan(0.14), ahead: 0.42, eye: 0.26, focus: 0.005, fov: 47 },
  "mowing-high": { label: "Above the cut", cuts: [0, 1], x: 10, z: 0, yaw: Math.atan(0.14), ahead: 2.5, eye: 1.55, focus: 0.005, fov: 47 },
  "green-collar": { label: "Green / collar", cuts: [0, 1], x: rimX(10), z: edgeZ, yaw: -0.46, ahead: 0.16, eye: 0.071, focus: 0.005, fov: 43 },
  "collar-fairway": { label: "Collar / fairway", cuts: [1, 2], x: rimX(11), z: edgeZ, yaw: -0.45, ahead: 0.21, eye: 0.096, focus: 0.009, fov: 42 },
  "fairway-first-cut": { label: "Fairway / first cut", cuts: [2, 3], x: sideX, z: edgeZ, yaw: -0.41, ahead: 0.29, eye: 0.129, focus: 0.018, fov: 41 },
  "fairway-rough": { label: "Fairway / rough", cuts: [4, 2], x: -14, z: 0, yaw: Math.PI + Math.atan(2 / 9), ahead: 0.72, eye: 0.33, focus: 0.025, fov: 48 },
  "first-cut-rough": { label: "First cut / rough", cuts: [3, 4], x: sideX + 1.9, z: edgeZ, yaw: -0.42, ahead: 0.42, eye: 0.205, focus: 0.036, fov: 43 },
};
export type TurfInspection = keyof typeof TURF_INSPECTIONS;

const approach = {
  surfaceAt(x, z) {
    const rim = Math.hypot(x - 0.14 * z, z * 0.83) - 10;
    if (rim < 0) return GREEN;
    if (rim < 1) return COLLAR;
    const side = Math.abs(x - 2 * Math.sin(z / 9)) - 14;
    const edge = Math.min(rim - 1, Math.max(side, -z - 2));
    return edge < 0 ? FAIRWAY : edge < 1.9 ? FIRST_CUT : ROUGH;
  },
} satisfies PlotLayout;

function golfScene(id: string, title: string, blurb: string, row: number, x: number, z: number, yaw: number, turfView: TurfView, showing: number): Scene {
  const { ahead, eye, fov } = TURF_VIEWS[turfView];
  // The west side of the rough study has a direct step up from the
  // fairway. The east side retains the usual intervening first cut.
  const layout = row === ROUGH ? { surfaceAt(x: number, z: number) {
    const surface = approach.surfaceAt(x, z);
    return x < 0 && surface === FIRST_CUT ? ROUGH : surface;
  } } : approach;
  return {
    id: "golf-" + id, title, blurb, turfView, row, layout, plot: -1,
    // Keep the collar distinct from both neighbouring cuts even when
    // the sun flattens their grain. Shared by the blades and clipmaps.
    species: turf(list => {
      list[GREEN].color = "#76964f";
      list[COLLAR].color = "#517747";
      list[FAIRWAY].color = "#678950";
      list[FIRST_CUT].color = "#56784a";
      if (row === ROUGH) {
        list[ROUGH].height = 0.06;
        list[ROUGH].heightCap = true;
      }
    }),
    view: { x: x + Math.sin(yaw) * ahead, z: z + Math.cos(yaw) * ahead, yaw, eye, pitch: -Math.atan2(eye, ahead), fov },
    ball: { ahead, showing, uncover: 0 },
    sun: row === ROUGH ? [225, 42] : row === FAIRWAY ? [215, 36] : row === COLLAR ? [278, 19] : [115, 26], wind: [72, 1.2],
    mow: row <= COLLAR ? [1.55, 32] : [2.65, -14],
    look: { edgeWobble: 0, stripes: row <= COLLAR ? 0.4 : 0.76, macro: 0.16 },
  };
}

export const SCENES: Scene[] = [
  {
    id: "green-at-dawn",
    title: "The green",
    blurb: "Creeping bent at a putting green's height of cut, a low sun raking across it, seen from where a ball lies.",
    species: turf(),
    plot: GREEN, row: GREEN,
    view: { x: 2, z: 16, eye: 0.3, yaw: 0.3, pitch: -0.12, fov: 44 },
    sun: [80, 9], wind: [70, 1],
  },
  {
    id: "the-collar",
    title: "The collar",
    blurb: "Green, collar, fairway, running away to the right: three heights of cut, each mown to a line, under a low sun that shows the steps. They are a few millimetres and the mower made them.",
    species: turf(),
    plot: -1, row: COLLAR,
    view: { x: 3.4, z: 1, eye: 0.4, yaw: TO_MEADOW + 0.75, pitch: -0.2, fov: 46 },
    sun: [20, 16], wind: [70, 2],
  },
  {
    id: "striped-fairway",
    title: "The fairway, mown in stripes",
    blurb: "Perennial rye laid one way and back by the mower. Nothing is painted: the stripes are how leaves lying towards you and away from you take the light. Walk round them.",
    species: turf(),
    plot: FAIRWAY, row: FAIRWAY,
    view: { x: 2, z: 30, eye: 6, yaw: 0.15, pitch: -0.3, fov: 50 },
    sun: [215, 38], wind: [70, 2], mow: [2.8, 8],
  },
  {
    id: "the-first-cut",
    title: "The first cut",
    blurb: "A mower's width of semi-rough between the fairway and the rough: fairway, first cut, rough, each a step up.",
    species: turf(),
    plot: -1, row: FIRST_CUT,
    view: { x: 9.2, z: 2, eye: 0.22, yaw: TO_MEADOW + 0.2, pitch: -0.08, fov: 48 },
    sun: [200, 30], wind: [70, 3],
  },
  {
    id: "the-rough",
    title: "The rough",
    blurb: "Rye and bluegrass kept long enough that a ball sits down in it. Clover has come in where nobody sprays.",
    species: turf(),
    plot: ROUGH, row: ROUGH,
    view: { x: 14, z: -6, eye: 0.3, yaw: -0.9, pitch: -0.1, fov: 48 },
    sun: [140, 40], wind: [90, 3.5],
  },
  {
    id: "deep-rough",
    title: "Deep rough",
    blurb: "Red fescue cut once or twice a year: fine, limp and laid over by its own weight.",
    species: turf(),
    plot: DEEP_ROUGH, row: DEEP_ROUGH,
    view: { x: -6, z: 12, eye: 0.45, yaw: 0.8, pitch: -0.08, fov: 48 },
    sun: [240, 26], wind: [200, 4.5],
  },
  {
    id: "links-in-seed",
    title: "Fescue in seed",
    blurb: "Never mown: thin and wispy, gone to straw and seed, with an evening wind going through it.",
    species: turf(),
    plot: FESCUE, row: FESCUE,
    view: { x: 12, z: 8, eye: 0.7, yaw: 1.1, pitch: -0.05, fov: 46 },
    sun: [285, 12], wind: [250, 7],
  },
  {
    id: "hay-meadow",
    title: "A hay meadow",
    blurb: "Knee-deep and uncut. Walk into it (W) and look back at the sun through the leaves.",
    species: turf(),
    plot: MEADOW, row: MEADOW,
    view: { x: -20, z: 6, eye: 1.0, yaw: 2.2, pitch: -0.04, fov: 52 },
    sun: [130, 20], wind: [200, 5],
  },
  {
    id: "mown-and-natural",
    title: "A mown edge and a natural one",
    blurb: "Rough is mown to a line. Beyond it the deep rough and the fescue are nobody's, and run into each other in tongues and single plants.",
    species: turf(),
    plot: -1, row: DEEP_ROUGH,
    view: { x: -15.5, z: 2, eye: 1.1, yaw: TO_FESCUE - 0.2, pitch: -0.16, fov: 52 },
    sun: [160, 34], wind: [250, 4],
  },
  {
    id: "ball-in-the-rough",
    title: "A ball in the rough",
    blurb: "A ball with 47% of it showing: held up by the grass, the leaves under it pressed down, none through it, and a lane kept open so you can see how it sits. Its lie is on the right, under Scene.",
    species: turf(),
    plot: ROUGH, row: ROUGH,
    view: { x: 14, z: -6, eye: 0.22, yaw: -0.9, pitch: -0.4, fov: 36 },
    sun: [140, 40], wind: [90, 3.5],
    ball: { ahead: 0.45, showing: 0.47, uncover: 0.55 },
  },
  {
    id: "from-above",
    title: "The whole plot from above",
    blurb: "Fourteen metres up: no leaves are drawn from here, and the ground carries every surface's colour and its patches.",
    species: turf(),
    plot: -1, row: GREEN,
    view: { x: 2, z: 14, eye: 14, yaw: 0.25, pitch: -1.0, fov: 55 },
    sun: [240, 40], wind: [70, 3],
  },
  {
    id: "bermuda-at-noon",
    title: "A bermuda fairway at midday",
    blurb: "A warm-season fairway under a high sun: short, stiff, pointed leaves, and hardly a shadow.",
    species: turf((list) => {
      list[FAIRWAY] = cloneSpecies([MORE_TURF.bermuda])[0];
    }),
    plot: FAIRWAY, row: FAIRWAY,
    view: { x: -2, z: 12, eye: 0.22, yaw: -0.2, pitch: -0.1, fov: 46 },
    sun: [180, 74], wind: [120, 2.5],
  },
  {
    id: "a-dry-summer",
    title: "A dry summer",
    blurb: "A lawn after six weeks without rain: straw, with the green left where the ground holds water.",
    species: turf((list) => {
      list[ROUGH] = { ...cloneSpecies([MORE_TURF.bluegrass])[0], name: "Parched lawn", dry: 0.22, color: "#a8974c", tipTint: [1.12, 1.04, 0.8], density: 0.8, height: 0.05, sheen: 0.1, rootShade: 0.55, variation: 0.3, patchKind: "blotches", patchSite: -1, patch: 0.4, patchSize: 1.4, patchTint: [0.58, 1.0, 0.66], patchTall: 1.15 };
    }),
    plot: ROUGH, row: ROUGH,
    view: { x: -4, z: -12, eye: 0.35, yaw: 2.6, pitch: -0.14, fov: 48 },
    sun: [200, 58], wind: [30, 2],
  },
  {
    id: "rushes",
    title: "Soft rush",
    blurb: "A marsh's plant, not a grass: no leaves, only round stiff stems, in tussocks with open ground between and last year's dead stems among the green.",
    species: turf((list) => {
      list[MEADOW] = cloneSpecies([MORE_PLANTS.rush])[0];
    }),
    plot: MEADOW, row: MEADOW,
    view: { x: -20, z: 6, eye: 1.7, yaw: 2.2, pitch: -0.32, fov: 52 },
    sun: [130, 24], wind: [200, 4],
  },
  {
    id: "flowers-in-the-deep-rough",
    title: "Flowers in the deep rough",
    blurb: "The deep rough's four, here in more colonies than it has as it is made, and still not everywhere: cat's-ear and bird's-foot trefoil on the drier ground, ox-eye daisies, creeping buttercup down in the hollows. Petals within a few strides of the eye, dots of their colour beyond.",
    species: turf((list) => {
      list[DEEP_ROUGH].blooms = [
        { flower: "catsear", perM2: 10, cover: 0.5, site: 0.5, where: "drifts" },
        { flower: "birdsfoot", perM2: 10, cover: 0.45, site: 0.7, where: "drifts" },
        { flower: "oxeye", perM2: 8, cover: 0.45, site: 0, where: "drifts" },
        { flower: "buttercup", perM2: 10, cover: 0.5, site: -0.8, where: "drifts" },
      ];
    }),
    plot: DEEP_ROUGH, row: DEEP_ROUGH,
    view: { x: 6, z: 0, eye: 0.42, yaw: -0.9, pitch: -0.3, fov: 42 },
    sun: [150, 42], wind: [90, 3],
  },
  {
    id: "dry-grass-in-flower",
    title: "Dry grass in flower",
    blurb: "Flowers that are not discs, thick in fescue: harebells hanging from hair-thin stalks, yarrow's flat white tops, ribwort plantain's dark spikes ringed with stamens, selfheal's violet spikes.",
    species: turf((list) => {
      list[FESCUE].blooms = [
        { flower: "harebell", perM2: 12, cover: 0.55, site: 0, where: "drifts" },
        { flower: "yarrow", perM2: 8, cover: 0.5, site: 0, where: "drifts" },
        { flower: "plantain", perM2: 10, cover: 0.5, site: 0, where: "drifts" },
        { flower: "selfheal", perM2: 10, cover: 0.5, site: 0, where: "drifts" },
      ];
    }),
    plot: FESCUE, row: FESCUE,
    view: { x: -26, z: 4, eye: 0.55, yaw: 2.4, pitch: -0.25, fov: 42 },
    sun: [160, 34], wind: [220, 2],
  },
  {
    id: "a-links",
    title: "A links",
    blurb: "Fine fescue mown for a fairway and a green, needle-leaved, grey-green and browning on the crowns where a links is not watered; red fescue rough, fescue in seed beyond it, and marram on the dunes on the other side.",
    species: cloneSpecies([GRASSES.fescueGreen, GRASSES.fescueFairway, GRASSES.redFescueRough, GRASSES.fescueInSeed, GRASSES.marram]),
    plot: -1, row: 1,
    layout: { bands: [5, 13, 21], beyond: [3, 4] },
    view: { x: -9, z: 2, eye: 0.9, yaw: TO_FESCUE - 0.25, pitch: -0.14, fov: 52 },
    sun: [200, 30], wind: [250, 7],
    mow: [2.5, 12],
  },
  {
    id: "marram",
    title: "Marram on the dunes",
    blurb: "A dune's grass: leaves rolled into stiff grey-green tubes, fanning from tussocks with open ground between, pale straw dead blades, and tall flower spikes.",
    species: cloneSpecies([GRASSES.fescueGreen, GRASSES.fescueFairway, GRASSES.redFescueRough, GRASSES.fescueInSeed, GRASSES.marram]),
    plot: 4, row: 4,
    layout: { bands: [5, 13, 21], beyond: [3, 4] },
    view: { x: 25, z: 4, eye: 1.5, yaw: 0.4, pitch: -0.3, fov: 52 },
    sun: [210, 26], wind: [250, 8],
  },
  {
    id: "native-grasses",
    title: "Natural grasses and rushes",
    blurb: "Sixteen unmown grasses, sedges, and rushes side by side: pick any species on the left, open Reference, and click Match view to compare live WebGPU foliage against studio plates.",
    species: cloneSpecies([
      GRASSES.yorkshireFog,
      GRASSES.marram,
      GRASSES.wavyHairGrass,
      GRASSES.softRush,
      GRASSES.sweetVernal,
      GRASSES.sheepsFescue,
      GRASSES.commonBent,
      GRASSES.creepingBent,
      GRASSES.fescueInSeed,
      GRASSES.hayMeadow,
      GRASSES.redFescueRough,
      GRASSES.saltmarshRush,
      GRASSES.tuftedHairGrass,
      GRASSES.purpleMoorGrass,
      GRASSES.cottonGrass,
      GRASSES.lymeGrass,
    ]),
    plot: 0, row: 0,
    view: { x: -14, z: 6, eye: 0.44, yaw: 2.35, pitch: -0.14, fov: 44 },
    sun: [315, 16], wind: [210, 3.5],
  },
  {
    id: "kikuyu-coast",
    title: "Kikuyu on a warm coast",
    blurb: "A green gone over to annual meadow-grass, kikuyu's broad stiff leaves in a dense mat for fairway and rough, and the long grass beyond dried out in a rainless summer.",
    species: (() => {
      const list = cloneSpecies([GRASSES.poaGreen, GRASSES.kikuyuFairway, GRASSES.kikuyuRough, GRASSES.fescueInSeed]);
      // (Unwatered grass in a dry summer is mostly dead leaves: straw, not green.)
      Object.assign(list[3], { dry: 0.7, color: "#a69a63", blooms: [] });
      return list;
    })(),
    plot: -1, row: 1,
    layout: { bands: [5, 13, 22], beyond: [3, 3] },
    view: { x: -10.5, z: 3, eye: 0.45, yaw: TO_FESCUE - 0.15, pitch: -0.12, fov: 48 },
    sun: [190, 58], wind: [270, 5],
    mow: [2.5, 12],
  },
  {
    id: "storybook",
    title: "Storybook",
    blurb: "The same rough with the style turned up: fewer, broader leaves and flat shading. Photographic to drawn is two sliders.",
    species: turf((list) => {
      Object.assign(list[ROUGH], { color: "#57a845", patch: 0 });
    }),
    plot: ROUGH, row: ROUGH,
    view: { x: 14, z: -6, eye: 0.7, yaw: -0.9, pitch: -0.12, fov: 50 },
    sun: [140, 46], wind: [90, 4],
    style: { broad: 0.85, flat: 0.9 }, look: { macro: 0.55, clumpSize: 1.4 },
  },
  {
    id: "one-plant",
    title: "One plant on the bench",
    blurb: "Every field is this, a few hundred thousand times. Drag to turn it; change its species on the right.",
    species: turf(),
    plot: -1, row: ROUGH, show: "One clump",
    view: { x: 10.6, z: 21, eye: 0.5, yaw: 0.36, pitch: -0.13, fov: 50 },
    sun: [300, 32], wind: [70, 2],
  },
  golfScene("green", "Putting green · 3.2 mm", "Creeping bent. Follow the grain under the ball as the light changes.", GREEN, 1, 0, 0.38, "macro", 0.97),
  golfScene("collar", "Collar · 8 mm", "The step from the putting surface to the collar, just beside the ball.", COLLAR, 10.035, 0, -0.44, "putt", 0.9),
  golfScene("fairway", "Fairway · 11 mm", "Alternating mower passes on ryegrass. Look back towards the green.", FAIRWAY, 0, 13.75, 0.08, "approach", 0.84),
  golfScene("first-cut", "First cut · 32 mm", "A ball nestled in the longer rye at the edge of the fairway.", FIRST_CUT, 14.12, 0, -0.46, "putt", 0.56),
  golfScene("rough", "Living Rough · 60 mm", "See how the rye folds around the ball. Try dew and the fairway edge.", ROUGH, 16.55, 0, -0.32, "putt", 0.58),
];
