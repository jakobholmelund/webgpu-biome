import assert from "node:assert/strict";
import test from "node:test";
import { LARGEST_SPRAY, capSprays } from "../src/cambium/sprayFill.ts";
import { growCambiumTree } from "../src/cambium.ts";
import { ALL_SPECIES } from "../src/species.ts";
import type { TwigInstances } from "../src/tree.ts";

const grow = (name: string) => growCambiumTree(ALL_SPECIES.find((s) => s.name === name)!, {} as never, 29).cambium!.twigs;
const median = (t: TwigInstances) => Float32Array.from(t.scale).sort()[t.count >> 1];
const largest = (t: TwigInstances) => t.scale.reduce((m, v) => Math.max(m, v), 0);

test("a cap lowers only the sprays above it", () => {
  const scale = Float32Array.from([0.2, 0.9, 1, 1.1, 1.14, 1.16, 2]);
  const t = { count: scale.length, scale } as unknown as TwigInstances;
  const most = LARGEST_SPRAY * median(t), was = [...scale];
  capSprays(t);
  was.forEach((v, i) => assert.ok(Math.abs(t.scale[i] - Math.min(v, most)) < 1e-6, `${i}`));
  capSprays({ count: 0, scale: new Float32Array(0) } as unknown as TwigInstances);
});

test("a broadleaf's largest spray is near its typical one; hanging strands and needles are left", () => {
  const rowan = grow("Rowan");
  assert.ok(largest(rowan) <= LARGEST_SPRAY * median(rowan) * 1.0001, `${largest(rowan)} of ${median(rowan)}`);
  const birch = grow("Silver birch");
  assert.ok(largest(birch) > 1.2 * median(birch), `${largest(birch)} of ${median(birch)}`);
});
