// The places there are to walk in, as the page (../grove.ts) needs to know them. Each is fetched when it is gone to.

import type * as THREE from "three/webgpu";
import type { ScannedCollider } from "webgpu-rocks/scanned";
import type { Where, lightAtHour } from "../grove/hours.ts";
import type { Level } from "../grove/levels.ts";
import type { Placed } from "../grove/layout.ts";
import type { Shade } from "../grove/shade.ts";
import type { GroveSky } from "../grove/sky.ts";
import type { PlaceGrounds } from "./grounds.ts";
import type { PlaceWeather } from "./made/edits.ts";
import { PLACE_NAMES, type PlaceName } from "./names.ts";

export type HourLight = ReturnType<typeof lightAtHour>;

/** A place's sky: the grove's own, or the fuller webgpu-clouds sky of a made place (weathers, shafts, dusk and night). */
export type PlaceSky = GroveSky & {
  attach?(scene: THREE.Scene): void;
  detach?(scene: THREE.Scene): void;
  setWeather?(name: PlaceWeather | undefined, overSeconds?: number): void;
  setShafts?(on: boolean): void;
  lightFor?(clock: number, date: number, where: Where, seconds?: number): HourLight;
};

/** A place that is there, to be drawn frame by frame. */
export interface Made {
  scene: THREE.Scene;
  shade: Shade;
  /** Toward the sun, as the place is lit from. */
  sun: THREE.Vector3;
  noise: THREE.Texture;
  time: THREE.Node<"float">;
  /** Its pictures are in. */
  ready: Promise<boolean>;
  counts: Record<string, number>;
  /** What a walker goes round: posts, and stones by their shape. */
  posts: readonly { x: number; z: number; r: number }[];
  stones: ScannedCollider | null;
  /** The grove's trees, which can be taken home: where each stands, and the pieces of the file they are in. */
  wood?: { stand: Placed[]; pack: string[] };
  use(level: Level): void;
  /** Before a frame is drawn. `off`: parts left out, to see what each costs. `dots`: how high the picture is that its detail is chosen for. */
  update(camera: THREE.PerspectiveCamera, now: number, off: ReadonlySet<string>, hour: HourLight, dots: number): void;
  dispose(): void;
}

export interface Place {
  /** What the picture shows, for those who have it read to them. */
  says: string;
  where: Where;
  /** The hour and the day of the year it opens at, and the ends of the two sliders (no year where the year changes nothing). */
  opens: { clock: number; date: number };
  day: readonly [number, number];
  year?: readonly [number, number];
  /** How much of its sky the clouds take, which day's they are, and the colour of the land they hang over where it is not green. */
  clouds: { cover: number; seed: number; land?: readonly [number, number, number]; weather?: PlaceWeather; shafts?: boolean };
  /** Where the wind blows to (x, z), and how fast (m/s). */
  wind: THREE.Vector3;
  /** Places worth standing: from (x, z), toward (x, z), pitch (degrees). */
  views: readonly (readonly [number, number, number, number, number])[];
  heightAt(x: number, z: number): number;
  /** The grounds it is laid with, where they are its own (tools/cook-grounds.mjs makes them beforehand). */
  grounds?: PlaceGrounds;
  /** Whether a walker may stand there. */
  dry(x: number, z: number): boolean;
  make(renderer: THREE.WebGPURenderer, clouds: PlaceSky, first: HourLight, telling: (what: string) => void): Promise<Made>;
}

/** By their names in the page's address: `?place=desert`. */
export const PLACES = {
  grove: { ...PLACE_NAMES.grove, load: async (): Promise<Place> => (await import("./grove.ts")).GROVE_PLACE },
  desert: { ...PLACE_NAMES.desert, load: async (): Promise<Place> => (await import("./desert.ts")).DESERT },
  lake: { ...PLACE_NAMES.lake, load: async (): Promise<Place> => (await import("./lake.ts")).LAKE },
  jungle: { ...PLACE_NAMES.jungle, load: async (): Promise<Place> => (await import("./jungle.ts")).JUNGLE },
} as const satisfies Record<PlaceName, { load: () => Promise<Place> }>;
